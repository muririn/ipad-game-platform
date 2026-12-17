import assert from 'node:assert/strict';
import {test} from 'node:test';
import {makeCloudWatchHandler,makeCloudWatchMetrics,makeTokyoCloudWatchHandler} from './cloudwatch-entrypoint.mjs';
import {DurableIncidentQueue} from './durable.ts';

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
   data=>{ data.MetricDataResults[0].StatusCode='PartialData'; return data; },
   data=>{ data.MetricDataResults[0].Timestamps=[new Date(base+P)]; return data; },
   data=>{ data.MetricDataResults[0].Timestamps=[]; data.MetricDataResults[0].Values=[]; return data; },
   ()=>{throw new Error('sensitive AWS message');},
 ]) {
   morph=adjust;
   assert.equal(await metrics.readClosedSum(metric),undefined);
 }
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
