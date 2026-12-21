import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {DurableIncidentQueue} from './durable.ts';
import {makeObservedDispatchQueue} from './observed-dispatch-queue.mjs';
const destination={repositoryId:1,appId:2,botUserId:3};
const inject=raw=>raw.lambda(randomUUID(),'{"code":"NETWORK_TIMEOUT","severity":"warning"}');
const bind=(q,claim)=>q.reconcile(claim,{complete:true,matches:[{managed:true,number:17,correlation:claim.payload.correlationId}]});
const snapshot=body=>({destination:{...destination,private:true,visibility:'private'},exhausted:true,pages:[[{repositoryId:1,appId:2,authorId:3,pullRequest:false,issueNumber:17,body}]]});
test('exact main durable queue refuses a linked old issue body, then acknowledges only the exact independently read generation',async()=>{
 let now=50000,body='';
 const raw=new DurableIncidentQueue(':memory:',()=>now);
 try {
  const make=()=>makeObservedDispatchQueue({queue:raw,destination,trustedRead:async()=>snapshot(body)});
  const q=make();
  assert.equal(inject(raw),'recorded');
  const a=await q.claim();
  assert.equal((await q.reconcile(a,{complete:true,matches:[]})).state,'create-once');
  body=a.payload.issue.body;
  assert.equal(inject(raw),'recorded');
  assert.equal((await bind(q,a)).state,'linked');
  assert.equal(await q.acknowledge(a),true);
  const b=await q.claim();
  assert.equal(b.generation,2);
  assert.equal((await bind(q,b)).state,'linked');
  assert.equal(await q.acknowledge(b),false);
  assert.equal(await q.release(b),true);
  now+=31_000;
  const fresh=make(), c=await fresh.claim();assert.equal(c.generation,2);
  assert.equal(await fresh.acknowledge(c),false);
  assert.equal((await bind(fresh,c)).state,'linked');
  body=c.payload.issue.body;
  assert.equal(inject(raw),'recorded');
  assert.equal(await fresh.acknowledge(c),true);
  assert.equal((await fresh.claim()).generation,3);
 }finally{raw.close();}
});
test('expired lease after independent readback cannot acknowledge',async()=>{
 let now=50000;const raw=new DurableIncidentQueue(':memory:',()=>now);let body='';
 try{
  const q=makeObservedDispatchQueue({queue:raw,destination,trustedRead:async()=>{now+=31_000;return snapshot(body);}});
  inject(raw);const claim=await q.claim();body=claim.payload.issue.body;
  await bind(q,claim);
  assert.equal(await q.acknowledge(claim),false);
  assert.equal((await q.claim()).generation,1);
 }finally{raw.close();}
});
test('wrong application and exact duplicate records cannot acknowledge a valid linked claim',async()=>{
 const raw=new DurableIncidentQueue(':memory:',()=>50000);
 try{
  inject(raw);
  let readback;
  const q=makeObservedDispatchQueue({queue:raw,destination,trustedRead:async()=>readback});
  const a=await q.claim();
  await bind(q,a);
  readback=snapshot(a.payload.issue.body);
  const [row]=readback.pages[0];
  row.appId=99;
  assert.equal(await q.acknowledge(a),false);
  row.appId=2;
  await bind(q,a);
  readback.pages[0].push({...row});
  assert.equal(await q.acknowledge(a),false);
  readback.pages[0].pop();
  await bind(q,a);
  assert.equal(await q.acknowledge(a),true);
  assert.equal(await q.claim(),undefined);
 }finally{raw.close();}
});
