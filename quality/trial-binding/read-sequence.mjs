// Pure reader choreography; no provider or credential handling.
import {evaluateAuthenticatedTrial as calc} from './authenticated-evidence.mjs';
function race(invoke, signal) {
 if (signal?.aborted) return Promise.reject();
 if (!signal) return Promise.resolve().then(invoke);
 return new Promise((resolve,reject)=>{
  const aborted=()=>reject();
  signal.addEventListener('abort',aborted,{once:true});
  Promise.resolve().then(()=>{if(signal.aborted)throw 0;return invoke();})
   .then(resolve,reject).finally(()=>signal.removeEventListener('abort',aborted));
 });
}
const clean=(raw,keys)=>Object.fromEntries(keys.filter(k=>raw&&Object.hasOwn(raw,k)&&['string','number','boolean'].includes(typeof raw[k])).map(k=>[k,raw[k]]));
const fields={"before":["site","scope","revision","saved","updated","readAt"],"after":["site","scope","revision","saved","updated","readAt"],"version":["site","id","commit","deployment"],"deploy":["site","version","id","type","status","completedAt"],"live":["site","kind","version","commit","deployment","readAt"],"qa":["site","version","commit","level","status","at","deployment"]};
const positive=n=>Number.isSafeInteger(n)&&n>0;
const atom=v=>typeof v==='string'&&/^[A-Za-z0-9._-]{1,160}$/.test(v);
export async function readTrialSequence(input,{registry,read,attestLive,clock,signal:hostSignal,timeoutMs=5000}={}){
 const hold=reason=>({allow:false,reason});
 let deadline, forwardAbort;
 try {
  const want=clean(input,['catalogKey','site','version','commit','require']);
  if(typeof want.catalogKey!=='string'||!/^[a-z0-9-]{1,64}$/.test(want.catalogKey)||
     !atom(want.site)||!(registry instanceof Map)||
     Map.prototype.get.call(registry,want.catalogKey)!==want.site||
     typeof want.commit!=='string'||!/^[a-f0-9]{40}$/.test(want.commit)||
     !atom(want.version)||!['chromium_fixture','apple_safari_device','ipad_home_screen_device'].includes(want.require)||
     typeof read!=='function'||typeof attestLive!=='function'||typeof clock!=='function')return hold('read_scope_unverified');
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>5000)return hold('read_evidence_unavailable');
  const controller=new globalThis.AbortController();
  const {signal}=controller;
  forwardAbort=()=>controller.abort();
  if(hostSignal?.aborted)forwardAbort();
  else hostSignal?.addEventListener('abort',forwardAbort,{once:true});
  deadline=globalThis.setTimeout(forwardAbort,timeoutMs);
  const scope=Object.freeze(clean(want,['site','version','catalogKey']));
  let firstReadAt, lastReadAt, lastClock;
  function observeClock(){
   const now=clock();
   if(!positive(now)||(lastClock!==undefined&&now<lastClock))throw new Error();
   lastClock=now;
   return now;
  }
  const get=async(k,extra={})=>{
   const started=observeClock();
   if((firstReadAt!==undefined&&started-firstReadAt>120000)||signal?.aborted)throw new Error();
   const raw=await race(()=>read(k,Object.freeze({...scope,...extra}),signal),signal);
   const v=clean(raw,[...fields[k],'readAt']);
   const now=observeClock();
   if(signal?.aborted||v.site!==want.site||!positive(v.readAt)||v.readAt>now||
      (lastReadAt!==undefined&&v.readAt<lastReadAt)||now-(firstReadAt??v.readAt)>120000)throw new Error();
   firstReadAt??=v.readAt;
   lastReadAt=v.readAt;
   if((k==='before'||k==='after')&&
      (v.scope!=='owner-only'||!atom(v.revision)||!positive(v.saved)||
       !positive(v.updated)||v.updated>v.readAt))throw new Error();
   if(k==='qa'&&(!positive(v.at)||v.at>v.readAt||!['pass','fail'].includes(v.status)))throw new Error();
   return v;
  };
  const before=await get('before'),version=await get('version');
  if(version.id!==want.version||version.commit!==want.commit)return hold('saved_version_mismatch');
  if(!atom(version.deployment))return hold('saved_only');
  const ext={deployment:version.deployment};
  const deploy=await get('deploy',ext);
  if(deploy.id!==ext.deployment||deploy.version!==want.version||deploy.type!=='publish')return hold('deployment_binding_mismatch');
  if(!['succeeded','failed','queued','pending','in_progress'].includes(deploy.status))
   return hold('read_evidence_unavailable');
  if(deploy.status!=='succeeded')return hold(deploy.status==='failed'?'publish_failed':'publish_not_ready');
  if(want.require!=='chromium_fixture'&&(!positive(deploy.completedAt)||deploy.completedAt>deploy.readAt))
   return hold('deployment_authority_unverified');
  const live=await get('live',ext);
  if(!['provider_current_pointer','approved_served_artifact'].includes(live.kind))
   return hold('live_version_unverified');
  if(live.version!==want.version||live.commit!==want.commit||live.deployment!==deploy.id)
   return hold('previous_or_other_live_version');
  const attest=async observation=>{
   const rawProof=await race(()=>attestLive(scope,Object.freeze(observation),signal),signal);
   if(!rawProof||signal?.aborted)return;
   return {
    ...clean(rawProof,['authorized','audienceVerified','audience','site','observedAt','source','current','cacheBypassed','exactBinding','deploymentId','deployedAt']),
    catalog:clean(rawProof.catalog,['key','site']),
   };
  };
  const proof=await attest(live);
  if(!proof)return hold('read_scope_unverified');
  const sameSaved=after=>['revision','updated','saved','scope'].every(k=>before[k]===after[k]);
  const after=await get('after');
  if(!sameSaved(after))return hold('changed_or_stale_read');
  const qa=await get('qa',{...ext,require:want.require});
  const initial=calc({want,before,version,deploy,live,after,qa,now:observeClock()},proof);
  if(!initial.allow)return initial;
  // Exact QA only attests a historical play. Re-read and independently attest
  // the live binding, then bracket it with a final owner metadata snapshot.
  const liveNow=await get('live',ext);
  if(liveNow.readAt<=qa.readAt||liveNow.kind!==live.kind)return hold('live_version_unverified');
  if(liveNow.version!==live.version||liveNow.commit!==live.commit||liveNow.deployment!==live.deployment)
   return hold('previous_or_other_live_version');
  const finalProof=await attest(liveNow);
  if(!finalProof)return hold('read_scope_unverified');
  const afterNow=await get('after');
  if(!sameSaved(afterNow))return hold('changed_or_stale_read');
  return calc({want,before,version,deploy,live:liveNow,after:afterNow,qa,now:observeClock()},finalProof);
 }catch{return hold('read_evidence_unavailable');}
 finally{
  if(deadline!==undefined)globalThis.clearTimeout(deadline);
  if(forwardAbort)hostSignal?.removeEventListener('abort',forwardAbort);
 }
}
