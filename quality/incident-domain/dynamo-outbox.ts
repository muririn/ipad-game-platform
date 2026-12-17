import type {GetCommandInput, TransactWriteCommandInput} from '@aws-sdk/lib-dynamodb';
import type {Claim, Reconciliation} from './durable.ts';
import {envelope, LIMITS, parse, uuid} from './incident.ts';

type Lease = {token:string; generation:number; until:number};
type Outbox = {rev:number; at:number; retryAt:number; acknowledged:number; reserved:boolean; issue:number|null; lease:Lease|null};
type Port = {
  read(input:GetCommandInput):Promise<Record<string,unknown>|undefined>;
  // Return false ONLY for a known conditional rejection; transport errors must throw.
  commit(input:TransactWriteCommandInput):Promise<boolean>;
};
const positive = (n:unknown):n is number => Number.isSafeInteger(n) && Number(n)>0;
const natural = (n:unknown):n is number => Number.isSafeInteger(n) && Number(n)>=0;
const validId = (n:unknown):n is string => typeof n==='string' && n.length===36 && uuid.test(n);
const fingerprintPattern = /^v1:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/;
const leaseMs = 30_000;

export function createDynamoIncidentOutbox(table:string, port:Port, clock:()=>number, token:()=>string) {
  if (!/^[A-Za-z0-9_.-]{3,255}$/.test(table)) throw new Error('INVALID_OUTBOX_TABLE');
  async function load(fingerprint:string) {
    if (fingerprint.length>80 || !fingerprintPattern.test(fingerprint)) return;
    const Key={PK:'HEALTH#V1', SK:'GROUP#'+fingerprint};
    const item=await port.read({TableName:table,Key,ConsistentRead:true});
    if (!item || item.PK!==Key.PK || item.SK!==Key.SK || item.fingerprint!==fingerprint ||
        !positive(item.generation) || item.generation>LIMITS.aggregate || !natural(item.acknowledgedGeneration) ||
        item.acknowledgedGeneration>item.generation || !validId(item.correlationId) || typeof item.backendObserved!=='boolean') return;
    const signal=parse(JSON.stringify({code:item.code,severity:item.severity}));
    if (!signal || fingerprint!=='v1:'+signal.code+':'+signal.severity) return;
    const existing=item.outboxState as Outbox|undefined;
    const state:Outbox=existing===undefined ? {
      rev:0, at:0, retryAt:0, acknowledged:item.acknowledgedGeneration, reserved:false, issue:null, lease:null,
    } : existing;
    if (!state || !natural(state.rev) || (existing!==undefined && state.rev===0) || state.rev>=Number.MAX_SAFE_INTEGER ||
        !natural(state.at) || !natural(state.retryAt) || state.acknowledged!==item.acknowledgedGeneration ||
        typeof state.reserved!=='boolean' || !(state.issue===null || positive(state.issue)) ||
        !(state.lease===null || (state.lease && validId(state.lease.token) && positive(state.lease.generation) &&
          state.lease.generation<=item.generation && natural(state.lease.until)))) return;
    const now=clock();
    if(!natural(now) || now<state.at || now>Number.MAX_SAFE_INTEGER-leaseMs) return;
    return {Key,state,now,signal,generation:item.generation,corr:item.correlationId,backend:item.backendObserved};
  }
  type Group = NonNullable<Awaited<ReturnType<typeof load>>>;
  function update(g:Group, next:Outbox, link?:number) {
    const prior=g.state.rev===0 ? 'attribute_not_exists(#s)' : '#s.#r = :rev';
    const command:TransactWriteCommandInput={TransactItems:[{Update:{
      TableName:table, Key:g.Key,
      ConditionExpression: '#g = :g AND #c = :c AND '+prior,
      UpdateExpression:'SET #s = :next, #a = :ack',
      ExpressionAttributeNames:{'#g':'generation','#c':'correlationId','#s':'outboxState','#a':'acknowledgedGeneration',
        ...(g.state.rev===0?{}:{'#r':'rev'})},
      ExpressionAttributeValues:{':g':g.generation,':c':g.corr,':next':{...next,rev:g.state.rev+1,at:g.now},
        ':ack':next.acknowledged,...(g.state.rev===0?{}:{':rev':g.state.rev})},
    }},...(link===undefined?[]:[{Put:{
      TableName:table,Item:{PK:g.Key.PK,SK:'ISSUE#'+link,group:g.Key.SK},
      ConditionExpression:'attribute_not_exists(PK)',
    }}])]};
    return port.commit(command);
  }
  async function active(claim:Claim) {
    const g=await load(claim.payload.fingerprint);
    const lease=g?.state.lease;
    return g&&lease&&g.corr===claim.payload.correlationId&&lease.token===claim.token&&
      lease.generation===claim.generation&&lease.until>g.now ? g : undefined;
  }
  return {
    async claim(fingerprint:string):Promise<Claim|undefined> {
      const g=await load(fingerprint);
      if(!g||g.state.acknowledged>=g.generation||g.state.retryAt>g.now||
        (g.state.lease&&g.state.lease.until>g.now)) return;
      const id=token();
      if(!validId(id)||id===g.state.lease?.token) return;
      const lease={token:id,generation:g.generation,until:g.now+leaseMs};
      if(!await update(g,{...g.state,lease})) return;
      return {token:id,generation:g.generation,payload:envelope(fingerprint,{
        correlationId:g.corr,signal:g.signal,seen:g.generation,backendObserved:g.backend,
      })};
    },
    async reconcile(claim:Claim,scan:Reconciliation) {
      const g=await active(claim);
      if(!g) return {state:'stale'} as const;
      if(g.state.issue!==null) return {state:'linked',issue:g.state.issue} as const;
      if(scan.complete!==true||!Array.isArray(scan.matches)||scan.matches.length>1) return {state:'blocked'} as const;
      const match=scan.matches[0];
      if(scan.matches.length===1) {
        if(!match||match.managed!==true||match.correlation!==g.corr||!positive(match.number))
          return {state:'blocked'} as const;
        return await update(g,{...g.state,issue:match.number},match.number)
          ? {state:'linked',issue:match.number} as const : {state:'blocked'} as const;
      }
      return !g.state.reserved&&await update(g,{...g.state,reserved:true})
        ? {state:'create-once'} as const : {state:'blocked'} as const;
    },
    async acknowledge(claim:Claim) {
      const g=await active(claim);
      return Boolean(g&&g.state.issue!==null&&g.state.acknowledged<claim.generation&&
        await update(g,{...g.state,acknowledged:claim.generation,lease:null}));
    },
    async release(claim:Claim) {
      const g=await active(claim);
      return Boolean(g&&await update(g,{...g.state,lease:null,retryAt:g.now+leaseMs}));
    },
  };
}
