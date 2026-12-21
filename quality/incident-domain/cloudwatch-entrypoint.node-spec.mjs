import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {execPath} from 'node:process';
import {gzipSync} from 'node:zlib';
import { URL } from 'node:url';
import {makeCloudWatchHandler,makeCloudWatchMetrics,makeTokyoCloudWatchHandler} from './cloudwatch-entrypoint.mjs';
import {DurableIncidentQueue} from './durable.ts';
import {dispatchPrivateIssue} from './cloudwatch-ticket.mjs';

const base=Date.parse('2026-12-17T12:00:00Z');
const P=300000;
const deadline={getRemainingTimeInMillis:()=>2500};
const toISO=t=>new Date(t).toISOString().replace('.000Z','Z');
const catalog='SAVE_CHECK_FAILED';
class Command {constructor(input){ this.input=input; }}
const metric={region:'ap-northeast-1',namespace:'IpadGame/Incident',statistic:'Sum',metricName:'SAVE_CHECK_FAILED-warning',
  periodSeconds:300,startMs:base,endMs:base+P};
function result(input,sum=10) {
 return {MetricDataResults:[{Id:'closedbucket',StatusCode:'Complete',
   Values:[sum],Timestamps:[input.StartTime]}]};
}
const alarm={schema:'ipad-game.incident-alarm.v1',code:catalog,severity:'warning',
 alarmEventId:'c4c1c1c9-6542-e61b-6ef0-8c4d36933a92',transitionAt:toISO(base+P)};
const sweep=t=>({schema:'ipad-game.incident-sweep.v1',code:catalog,severity:'warning',scheduledAt:toISO(t)});

test('SDK uses exact Tokyo metric and verifies complete, unpaginated and correctly timestamped response',async()=>{
 let seen;
 let morph=x=>x;
 const client={async send(command,options){
   assert.ok(command instanceof Command);
   assert.equal(options.abortSignal.aborted,false);
   seen=command.input;
   return morph(result(seen));
 }};
 const metrics=makeCloudWatchMetrics({client,GetMetricDataCommand:Command,abortSignal:{aborted:false}});
 assert.equal(await metrics.readClosedSum(metric),10);
 assert.equal(seen.StartTime.toISOString(),'2026-12-17T12:00:00.000Z');
 assert.equal(seen.EndTime.toISOString(),'2026-12-17T12:05:00.000Z');
 assert.deepEqual(seen.MetricDataQueries,[{Id:'closedbucket',ReturnData:true,MetricStat:{
   Metric:{Namespace:'IpadGame/Incident',MetricName:'SAVE_CHECK_FAILED-warning'},Period:300,Stat:'Sum',
 }}]);
 assert.equal(await metrics.readClosedSum({...metric,metricName:'arbitrary-name'}),undefined);
 for(const adjust of [
   data=>({...data,NextToken:'next'}),
   data=>{ data.MetricDataResults[0].Id='otherbucket'; return data; },
   data=>{ delete data.MetricDataResults[0].Id; return data; },
   data=>{ data.MetricDataResults[0].StatusCode='PartialData'; return data; },
   data=>{ data.MetricDataResults[0].Timestamps=[new Date(base+P)]; return data; },
   data=>{ data.MetricDataResults[0].Timestamps=[]; data.MetricDataResults[0].Values=[]; return data; },
   ()=>{throw new Error('sensitive AWS message');},
 ]) {
   morph=adjust;
   assert.equal(await metrics.readClosedSum(metric),undefined);
 }
});

test('a valid metric response arriving after abort is not treated as an observation',async t=>{
 const controller=new globalThis.AbortController();
 let complete;
 const response=new Promise(resolve=>{complete=resolve;});
 const send=t.mock.fn(()=>response);
 const metrics=makeCloudWatchMetrics({client:{send},GetMetricDataCommand:Command,abortSignal:controller.signal});
 const pending=metrics.readClosedSum(metric);
 assert.equal(send.mock.callCount(),1);
 const [command,options]=send.mock.calls[0].arguments;
 assert.equal(options.abortSignal,controller.signal);
 controller.abort();
 complete(result(command.input,7));
 assert.equal(await pending,undefined);
 const retry=new globalThis.AbortController();
 const retryMetrics=makeCloudWatchMetrics({client:{send},GetMetricDataCommand:Command,abortSignal:retry.signal});
 assert.equal(await retryMetrics.readClosedSum(metric),7);
 assert.equal(send.mock.callCount(),2);
});

test('alarm not counted; eventually available datapoint is retried and deduplicated across alarms and sweep',async()=>{
 let now=base+P;
 let ready=false;
 let calls=0;
 const queue=new DurableIncidentQueue(':memory:',()=>now);
 const client={async send({input}){
   calls++;
   if (input.StartTime.getTime()===base && ready) return result(input);
   return {MetricDataResults:[{Id:'closedbucket',StatusCode:'Complete',Timestamps:[],Values:[]}]};
 }};
 try {
   const run=makeCloudWatchHandler({client,GetMetricDataCommand:Command,queue,isOperational:async()=>true,clock:()=>now});
   assert.deepEqual(await run(alarm,deadline),{state:'deferred',recorded:0});
   assert.equal(calls,0);
   now+=P;
   assert.deepEqual(await run(sweep(now),deadline),{state:'deferred',recorded:0});
   assert.equal(calls,2);
   now+=P;
   ready=true;
   assert.deepEqual(await run(sweep(now),deadline),{state:'deferred',recorded:10});
   assert.equal((await run(alarm,deadline)).recorded,0);
   assert.equal(queue.claim()?.generation,10);
 } finally { queue.close(); }
});
test('future/stale events, missing durable dependencies and closed budget never read metrics',async()=>{
 const run=makeCloudWatchHandler({clock:()=>base+2*P});
 assert.equal((await run(sweep(base+2*P),deadline)).state,'held');
 assert.equal((await run(sweep(base+3*P),deadline)).state,'ignored');
 assert.equal((await run(sweep(base-P),deadline)).state,'ignored');
 assert.equal((await run({...alarm,reason:'private'},deadline)).state,'ignored');
 const denied=makeCloudWatchHandler({clock:()=>base+2*P,GetMetricDataCommand:Command,
    isOperational:async()=>false,queue:{lambda:()=>assert.fail('writes')},client:{send:()=>assert.fail('reads')}});
 assert.equal((await denied(sweep(base+2*P),deadline)).state,'held');
});
test('deployment composition pins Tokyo and one SDK attempt', async()=>{
 let config;
 class Client { constructor(input){config=input;} send(){assert.fail('closed gate');} }
 const run=makeTokyoCloudWatchHandler({CloudWatchClient:Client,GetMetricDataCommand:Command,
   queue:{lambda:()=>assert.fail('closed gate')},clock:()=>base+2*P,isOperational:async()=>false});
 assert.deepEqual(config,{region:'ap-northeast-1',maxAttempts:1});
 assert.equal((await run(sweep(base+2*P),deadline)).state,'held');
});

const resources=JSON.parse(readFileSync(new URL('../../infra/observability/template.json',import.meta.url))).Resources;
const mockEvent={id:'00000000-0000-4000-8000-000000000000',time:'2026-12-17T12:05:00Z'};
const make=(send,queue,gate=()=>true)=>makeCloudWatchHandler({client:{send},GetMetricDataCommand:class{constructor(input){this.input=input}},queue:{lambda:queue},isOperational:gate,clock:()=>Date.parse('2026-12-17T12:10:00Z')});
const context={getRemainingTimeInMillis:()=>3000};
test('two complete result rows for one metric never admit ambiguous incidents',async t=>{
 const admit=t.mock.fn(()=> 'recorded');
 const send=t.mock.fn(async({input})=>{
  const response=result(input,2);
  response.MetricDataResults.push(result(input,4).MetricDataResults[0]);
  return response;
 });
 const run=make(send,admit);
 assert.deepEqual(await run(alarm,context),{state:'deferred',recorded:0});
 assert.equal(send.mock.callCount(),1);
 assert.equal(admit.mock.callCount(),0);
 send.mock.mockImplementation(async({input})=>result(input,2));
 assert.deepEqual(await run(alarm,context),{state:'complete',recorded:2});
 assert.equal(send.mock.callCount(),2);
 assert.equal(admit.mock.callCount(),2);
});

test('invocation deadline stops further admission and replay reuses the durable receipt',async t=>{
 const controller=new globalThis.AbortController(),next=new globalThis.AbortController(),timeoutCalls=[];
 t.mock.method(globalThis.AbortSignal,'timeout',ms=>{timeoutCalls.push(ms);return timeoutCalls.length===1?controller.signal:next.signal;});
 const seen=new Set();let attempts=0;
 const run=make(async({input})=>result(input,3),(key)=>{
  attempts++;
  if(seen.has(key))return 'duplicate';
  seen.add(key);
  if(attempts===1)controller.abort();
  return 'recorded';
 });
 assert.deepEqual(await run(alarm,context),{state:'deferred',recorded:1});
 assert.equal(attempts,1);
 assert.deepEqual(await run(alarm,context),{state:'complete',recorded:2});
 assert.equal(attempts,4);
 assert.equal(seen.size,3);
 assert.deepEqual(timeoutCalls,[1500,1500]);
});

test('an operational gate resolving after the deadline cannot read or admit incidents',async t=>{
 const controller=new globalThis.AbortController();
 t.mock.method(globalThis.AbortSignal,'timeout',()=>controller.signal);
 let allow;
 const permission=new Promise(resolve=>{allow=resolve;});
 const check=t.mock.fn(()=>permission);
 const read=t.mock.fn();
 const write=t.mock.fn();
 const run=make(read,write,check);
 const pending=run(alarm,context);
 assert.equal(check.mock.callCount(),1);
 assert.deepEqual(check.mock.calls[0].arguments,[controller.signal]);
 controller.abort();
 allow(true);
 assert.deepEqual(await pending,{state:'held',recorded:0});
 assert.equal(read.mock.callCount(),0);
 assert.equal(write.mock.callCount(),0);
});

test('bounded alarm redeliveries keep partial queue failure distinct from duplicate recovery',async()=>{
 const pending = new Set();
 const calls = [];
 let failOnce = true;
 const run=make(async({input})=>result(input,4),(key,body)=>{
  assert.deepEqual(JSON.parse(body),{code:catalog,severity:'warning'});
  if(pending.has(key)){calls.push('duplicate');return 'duplicate';}
  if(failOnce && pending.size===2){failOnce=false;calls.push('throttled');return 'throttled';}
  pending.add(key);calls.push('recorded');return 'recorded';
 });
 assert.deepEqual(await run(alarm,context),{state:'deferred',recorded:2});
 assert.deepEqual(await run(alarm,context),{state:'complete',recorded:2});
 assert.deepEqual(await run(alarm,context),{state:'complete',recorded:0});
 assert.equal(pending.size,4);
 assert.deepEqual(calls,['recorded','recorded','throttled','duplicate','duplicate','recorded','recorded','duplicate','duplicate','duplicate','duplicate']);
});

test('exact IaC takes metric filters, not a raw Logs subscription; encoded raw data never reaches scope gate or SDK',async()=>{
 assert.equal(Object.values(resources).some(r=>r.Type==='AWS::Logs::SubscriptionFilter'),false);
 const data=gzipSync(JSON.stringify({messageType:'DATA_MESSAGE',logEvents:[{id:'fixture',message:'SYNTHETIC_PRIVATE_CANARY'}]})).toString('base64');
 const never=()=>assert.fail('unauthorized boundary call');
 const f=make(never,never,never);
 for(const event of [{awslogs:{data}},{awslogs:{data:'malformed'}},{...mockEvent,source:'aws.cloudwatch',detail:{}}]) assert.deepEqual(await f(event,context),{state:'ignored',recorded:0});
});
test('each exact EventBridge transformer reaches its matching closed metric and sanitized deduplicated records',async()=>{
 const filters=Object.values(resources).filter(r=>r.Type==='AWS::Logs::MetricFilter');
 const rules=Object.values(resources).filter(r=>r.Type==='AWS::Events::Rule' && r.Properties.EventPattern);
 assert.ok(rules.length>0); assert.equal(filters.length,rules.length);
 for(const rule of rules){
  const tr=rule.Properties.Targets[0].InputTransformer;
  const input=JSON.parse(tr.InputTemplate.replace(/<(id|at)>/g,(_,k)=>JSON.stringify(mockEvent[tr.InputPathsMap[k].slice(2)])));
  const signal={code:input.code,severity:input.severity};
  const [filter]=filters.filter(x=>x.Properties.MetricTransformations[0].MetricName===signal.code+'-'+signal.severity);
  assert.ok(filter);
  const expected=filter.Properties.MetricTransformations[0];
  const receipts=new Map();
  const f=make(async({input})=>{
   const q=input.MetricDataQueries[0];
   assert.deepEqual(q.MetricStat.Metric,{Namespace:expected.MetricNamespace,MetricName:expected.MetricName});
   assert.equal(q.MetricStat.Stat,'Sum');
   assert.equal(input.StartTime.toISOString(),'2026-12-17T12:00:00.000Z');
   return {MetricDataResults:[{Id:'closedbucket',StatusCode:'Complete',Values:[2],Timestamps:[input.StartTime]}]};
  },(key,body)=>{
   assert.deepEqual(JSON.parse(body),signal);assert.notEqual(key,mockEvent.id);
   if(receipts.has(key)) return 'duplicate';
   receipts.set(key,body);return 'recorded';
  });
  assert.deepEqual(await f(input,context),{state:'complete',recorded:2});
  assert.deepEqual(await f({...input,alarmEventId:'00000000-0000-4000-8000-000000000001'},context),{state:'complete',recorded:0});
  assert.equal(receipts.size,2);
 }
});

test('a saturated recent bucket never suppresses the neighboring valid bucket on its final sweep',async()=>{
 const now=base+3*P;
 const queue=new DurableIncidentQueue(':memory:',()=>now);
 const queries=[];
 const client={async send({input}){
   const start=input.StartTime.getTime();
   queries.push(start);
   return result(input,start===base+P?31:10);
 }};
 try {
   const run=makeCloudWatchHandler({client,GetMetricDataCommand:Command,queue,isOperational:async()=>true,clock:()=>now});
   assert.deepEqual(await run(sweep(now),deadline),{state:'saturated',recorded:10});
   assert.deepEqual(queries,[base+P,base]);
   assert.deepEqual(await run(sweep(now),deadline),{state:'saturated',recorded:0});
   assert.equal(queue.claim()?.generation,10);
 } finally { queue.close(); }
});

for (const kind of ['PartialData','NextToken']) {
 test(`an incomplete recent bucket (${kind}) preserves the older bucket and can recover`,async()=>{
  let now=base+3*P;
  let ready=false;
  const queue=new DurableIncidentQueue(':memory:',()=>now);
  const reads=[];
  const writes=[];
  const client={async send({input}){
   const start=input.StartTime.getTime();
   reads.push([start,input.EndTime.getTime()]);
   const response=result(input,start===base+2*P?0:1);
   if(start===base+P&&!ready){
    if(kind==='PartialData') response.MetricDataResults[0].StatusCode='PartialData';
    else response.NextToken='opaque-fixture';
   }
   return response;
  }};
  const observed={lambda(id,body){writes.push([id,body]);return queue.lambda(id,body);}};
  try {
   const run=makeCloudWatchHandler({client,GetMetricDataCommand:Command,queue:observed,isOperational:async()=>true,clock:()=>now});
   const event=sweep(now);
   assert.deepEqual(await run(event,deadline),{state:'deferred',recorded:1});
   assert.deepEqual(reads.splice(0),[[base+P,base+2*P],[base,base+P]]);
   assert.equal(writes.length,1);
   assert.deepEqual(JSON.parse(writes[0][1]),{code:catalog,severity:'warning'});
   assert.deepEqual(await run(event,deadline),{state:'deferred',recorded:0});
   assert.deepEqual(reads.splice(0),[[base+P,base+2*P],[base,base+P]]);
   assert.deepEqual(writes[1],writes[0]);
   ready=true;
   now+=P;
   assert.deepEqual(await run(sweep(now),deadline),{state:'complete',recorded:1});
   assert.deepEqual(reads,[[base+2*P,base+3*P],[base+P,base+2*P]]);
   assert.equal(writes.length,3);
   assert.notEqual(writes[2][0],writes[0][0]);
  } finally {queue.close();}
 });
}

test('each generated sweep transformer reconciles the older valid bucket after a saturated one',async()=>{
 const filters=Object.values(resources).filter(r=>r.Type==='AWS::Logs::MetricFilter');
 const sweeps=Object.values(resources).filter(r=>r.Type==='AWS::Events::Rule' && r.Properties.ScheduleExpression);
 assert.equal(sweeps.length,8);
 assert.equal(sweeps.length,filters.length);
 const now=base+3*P;
 for(const rule of sweeps){
  const tr=rule.Properties.Targets[0].InputTransformer;
  const upstream={time:toISO(now)};
  const event=JSON.parse(tr.InputTemplate.replace(/<at>/g,()=>JSON.stringify(upstream[tr.InputPathsMap.at.slice(2)])));
  const name=event.code+'-'+event.severity;
  assert.ok(filters.some(r=>r.Properties.MetricTransformations[0].MetricName===name));
  const queue=new DurableIncidentQueue(':memory:',()=>now);
  const queried=[];
  const client={async send({input}){
   const start=input.StartTime.getTime();
   queried.push(start);
   assert.deepEqual(input.MetricDataQueries[0].MetricStat.Metric,{Namespace:'IpadGame/Incident',MetricName:name});
   return result(input,start===base+P?31:10);
  }};
  try {
   const run=makeCloudWatchHandler({client,GetMetricDataCommand:Command,queue,isOperational:async()=>true,clock:()=>now});
   assert.deepEqual(await run(event,deadline),{state:'saturated',recorded:10});
   assert.deepEqual(queried,[base+P,base]);
   assert.deepEqual(await run(event,deadline),{state:'saturated',recorded:0});
   assert.equal(queue.claim()?.generation,10);
  } finally { queue.close(); }
 }
});
const restartBase=Date.parse('2026-12-17T12:00:00Z'), restartNow=restartBase+600000;
const restartEvent={schema:'ipad-game.incident-alarm.v1',code:'SAVE_CHECK_FAILED',severity:'warning',alarmEventId:'c4c1c1c9-6542-e61b-6ef0-8c4d36933a92',transitionAt:'2026-12-17T12:05:00Z'};
function restartIntake(queue,time){
  return makeCloudWatchHandler({clock:()=>time,queue,isOperational:async()=>true,
    GetMetricDataCommand:class{constructor(input){this.input=input}},
    client:{async send({input}){return {MetricDataResults:[{Id:'closedbucket',StatusCode:'Complete',Timestamps:[input.StartTime],Values:[10]}]}}},
  })(restartEvent,{getRemainingTimeInMillis:()=>3000});
}

const bootstrap = `
import assert from 'node:assert/strict';
import {DurableIncidentQueue} from ${JSON.stringify(new URL('./durable.ts',import.meta.url).href)};
import {makeCloudWatchHandler} from ${JSON.stringify(new URL('./cloudwatch-entrypoint.mjs',import.meta.url).href)};
const base=Date.parse('2026-12-17T12:00:00Z'), now=base+600000;
const event={schema:'ipad-game.incident-alarm.v1',code:'SAVE_CHECK_FAILED',severity:'warning',alarmEventId:'c4c1c1c9-6542-e61b-6ef0-8c4d36933a92',transitionAt:'2026-12-17T12:05:00Z'};
function intake(queue,time){
  return makeCloudWatchHandler({clock:()=>time,queue,isOperational:async()=>true,
    GetMetricDataCommand:class{constructor(input){this.input=input}},
    client:{async send({input}){return {MetricDataResults:[{Id:'closedbucket',StatusCode:'Complete',Timestamps:[input.StartTime],Values:[10]}]}}},
  })(event,{getRemainingTimeInMillis:()=>3000});
}

  const queue=new DurableIncidentQueue(process.argv[1],()=>now);
  assert.equal((await intake(queue,now)).recorded,10);
  const claim=queue.claim(); 
  assert.equal(claim.generation,10);
  assert.deepEqual(queue.reconcile(claim,{complete:true,matches:[]}),{state:'create-once'});
  process.kill(process.pid,'SIGKILL');
`;
test('restart after uncertain create keeps sticky reservation and exact receipts',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'incident-restart-'));
  const db=join(dir,'queue.sqlite');
  try{
    const child=spawnSync(execPath,['--input-type=module','--eval',bootstrap,db],{encoding:'utf8'});
    assert.equal(child.signal,'SIGKILL',child.stderr);
    let time=restartNow+1000;
    const queue=new DurableIncidentQueue(db,()=>time);
    try{
      assert.equal((await restartIntake(queue,time)).recorded,0);
      assert.equal(queue.claim(),undefined);
      time=restartNow+31000;
      const claim=queue.claim();
      assert.equal(claim.generation,10);
      assert.deepEqual(queue.reconcile(claim,{complete:true,matches:[]}),{state:'blocked'});
      const match={number:123,managed:true,correlation:claim.payload.correlationId};
      assert.deepEqual(queue.reconcile(claim,{complete:false,matches:[match]}),{state:'blocked'});
      assert.deepEqual(queue.reconcile(claim,{complete:true,matches:[{...match,managed:false}]}),{state:'blocked'});
      assert.deepEqual(queue.reconcile(claim,{complete:true,matches:[match]}),{state:'linked',issue:123});
      assert.equal(queue.acknowledge(claim),true);
    } finally { queue.close(); }
    const reopened=new DurableIncidentQueue(db,()=>restartNow+32000);
    try{
      assert.equal((await restartIntake(reopened,restartNow+32000)).recorded,0);
      assert.equal(reopened.claim(),undefined);
    } finally { reopened.close(); }
  } finally {rmSync(dir,{recursive:true,force:true})}
});

test('created Issue survives failed durable acknowledgement across a restarted intake',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'incident-ack-restart-'));
 const db=join(dir,'queue.sqlite');
 const expected={repositoryId:1499292716,appId:999,botUserId:1000};
 let posts=0,body;
 const dispatch=queue=>dispatchPrivateIssue({queue,expected,token:'ghs_SyntheticTestOnly',signal:{aborted:false},
  lookup:async()=>({destination:{...expected,private:true,visibility:'private'},exhausted:true,pages:[body?[{
   repositoryId:expected.repositoryId,appId:expected.appId,authorId:expected.botUserId,
   pullRequest:false,issueNumber:8,body,
  }]:[]]}),
  request:async(_,{method,body:input})=>{
   if(method==='GET')return {status:200,json:async()=>({id:expected.repositoryId,full_name:'muririn/ipad-game-platform',
    private:true,visibility:'private',archived:false,disabled:false})};
   assert.equal(method,'POST');posts++;body=JSON.parse(input).body;
   return {status:201};
  },
 });
 try{
  const first=new DurableIncidentQueue(db,()=>restartNow);
  try{
   assert.equal((await restartIntake(first,restartNow)).recorded,10);
   const ackFailure={claim:()=>first.claim(),reconcile:(...args)=>first.reconcile(...args),
    release:(...args)=>first.release(...args),acknowledge:()=>{throw new Error('synthetic lost durable acknowledgement');}};
   assert.equal(await dispatch(ackFailure),'pending-readback');
   assert.equal(posts,1);
  }finally{first.close();}
  const later=restartNow+31_000;
  const reopened=new DurableIncidentQueue(db,()=>later);
  try{
   assert.equal((await restartIntake(reopened,later)).recorded,0);
   assert.equal(await dispatch(reopened),'linked');
   assert.equal(await dispatch(reopened),'idle');
   assert.equal(posts,1);
  }finally{reopened.close();}
 }finally{rmSync(dir,{recursive:true,force:true});}
});
