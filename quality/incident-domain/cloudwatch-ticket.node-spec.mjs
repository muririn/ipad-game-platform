import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DurableIncidentQueue} from './durable.ts';
import {dispatchPrivateIssue,ingestClosedMetric,readAlarmHint} from './cloudwatch-ticket.mjs';

const start = 1800000;
const now = start+600000;
const catalog=['SAVE_CHECK_FAILED','RANK_CHECK_FAILED','NETWORK_TIMEOUT','UNHANDLED_FAILURE'];
const hint=(code='SAVE_CHECK_FAILED',severity='warning')=>({
 schema:'ipad-game.incident-alarm.v1',code,severity,
 alarmEventId:'c4c1c1c9-6542-e61b-6ef0-8c4d36933a92',transitionAt:'2026-12-17T12:00:00Z',
});
const expected={repositoryId:1499292716,appId:999,botUserId:1000};
const repo={id:expected.repositoryId,full_name:'muririn/ipad-game-platform',private:true,visibility:'private',archived:false,disabled:false};
const token='ghs_FakeTokenNotARealCredential';
const signal = {aborted:false};
const inRepo=(body)=>({
 repositoryId:expected.repositoryId,appId:expected.appId,authorId:expected.botUserId,pullRequest:false,body,issueNumber:8,
});
const snapshot=(rows=[],exhausted=true)=>({destination:{...expected,private:true,visibility:'private'},exhausted,pages:[rows]});

test('all 8 IaC transformer values are allowed; raw reasons, users and unknown codes are rejected', () => {
 for(const code of catalog) for (const severity of ['warning','error'])
   assert.deepEqual(readAlarmHint(hint(code,severity)),{code,severity});
 assert.equal(readAlarmHint({...hint(),reason:'sensitive'}),undefined);
 assert.equal(readAlarmHint({...hint(),userId:'private'}),undefined);
 assert.equal(readAlarmHint(hint('PARSE_STACK','error')),undefined);
});

test('closed CloudWatch Sum=10; same window replay -> exactly ten observations in one private issue',async() => {
 const queue=new DurableIncidentQueue(':memory:',()=>now);
 try {
   const metrics={async readClosedSum(query){
     assert.deepEqual(query,{region:'ap-northeast-1',namespace:'IpadGame/Incident',metricName:'SAVE_CHECK_FAILED-warning',
       startMs:start,endMs:start+300000,periodSeconds:300,statistic:'Sum'});
     return 10;
   }};
   const feed=(h)=>ingestClosedMetric({alarmHint:h,windowStart:start,now,metrics,queue});
   assert.deepEqual(await feed(hint()),{state:'complete',recorded:10});
   assert.deepEqual(await feed({...hint(),alarmEventId:'aaaa1111-bbbb-0000-0000-111122223333'}),{state:'complete',recorded:0});
   let body='';
   let posts=0;
   const dispatch=()=>dispatchPrivateIssue({queue,expected,token,signal,lookup:async()=>snapshot(body?[inRepo(body)]:[]),
     async request(url,options){
       assert.equal(options.redirect,'error');
       assert.ok(url.startsWith('https://api.github.com/repos/muririn/ipad-game-platform'));
       if(options.method==='GET') return {status:200,json:async()=>repo};
       posts++;
       const request=JSON.parse(options.body);
       assert.deepEqual(Object.keys(request),['title','body']);
       assert.match(request.body,/Occurrences: 10/);
       assert.doesNotMatch(request.body,/c4c1c1c9|aaaa1111|ghs_Fake|https:\/\//);
       body=request.body;
       return {status:201};
     }});
   assert.equal(await dispatch(),'linked');
   assert.equal(await dispatch(),'idle');
   assert.equal(posts,1);
 } finally {queue.close();}
});

test('public repo, incomplete snapshot and POST ambiguity all fail closed',async() => {
 let clock=now;
 const queue=new DurableIncidentQueue(':memory:',()=>clock);
 try {
   await ingestClosedMetric({alarmHint:hint(),windowStart:start,now,metrics:{readClosedSum:async()=>1},queue});
   let posts=0;
   const run=(repository,exhausted)=>dispatchPrivateIssue({queue,expected,token,signal,lookup:async()=>snapshot([],exhausted),
     async request(url,options){
       if(options.method==='GET') return {status:200,json:async()=>repository};
       posts++;
       throw new Error('private incidental exception is never returned');
     }});
   assert.equal(await run({...repo,private:false,visibility:'public'},true),'held');
   clock+=31000;
   assert.equal(await run(repo,false),'held');
   clock+=31000;
   assert.equal(await run(repo,true),'pending-readback');
   clock+=31000;
   assert.equal(await run(repo,true),'held');
   assert.equal(posts,1);
 } finally {queue.close();}
});

test('unclosed windows, invalid Sum and oversized buckets never invent observations',async()=>{
 const options={alarmHint:hint(),windowStart:start,now,queue:{lambda:()=>assert.fail('unexpected record')}};
 assert.equal((await ingestClosedMetric({...options,now:start+599999,metrics:{readClosedSum:()=>assert.fail()}})).state,'invalid');
 assert.equal((await ingestClosedMetric({...options,metrics:{readClosedSum:async()=>31}})).state,'saturated');
 assert.equal((await ingestClosedMetric({...options,metrics:{readClosedSum:async()=>1.2}})).state,'unavailable');
});

test('claim and lease release failures stay sanitized; expiry recovers without a second POST', async()=>{
 let clock=now,posts=0;
 const real=new DurableIncidentQueue(':memory:',()=>clock);
 let body='';
 const fail=()=>{throw new Error('synthetic provider detail must not escape');};
 const request=async (_url,{method,body:incoming})=>{
   if(method==='GET') return {status:200,json:async()=>repo};
   posts++;body=JSON.parse(incoming).body;
   return fail();
 };
 const run=(queue,req=request)=>dispatchPrivateIssue({queue,expected,token,signal,request:req,
   lookup:async()=>snapshot(body?[inRepo(body)]:[])});
 try {
   assert.equal(await run({claim:fail},()=>assert.fail('provider called after failed claim')),'held');
   await ingestClosedMetric({alarmHint:hint(),windowStart:start,now,metrics:{readClosedSum:async()=>1},queue:real});
   const flaky={claim:()=>real.claim(),reconcile:(...a)=>real.reconcile(...a),release:fail};
   assert.equal(await run(flaky),'pending-readback');
   assert.equal(posts,1);
   assert.equal(await run(real),'idle');
   clock+=31000;
   assert.equal(await run(real),'linked');
   assert.equal(posts,1);
   assert.equal(await run(real),'idle');
 } finally {real.close();}
});

test('stale dispatcher cannot create; a lost response needs unique multi-page readback', {timeout:5000}, async () => {
 let clock=now,posts=0,body='',pages=[[]],stalePosts=0;
 const queue=new DurableIncidentQueue(':memory:',()=>clock);
 const releaseOldRead=Promise.withResolvers(),oldReading=Promise.withResolvers();
 const newPosting=Promise.withResolvers(),newResponse=Promise.withResolvers();
 const ok=()=>({status:200,json:async()=>repo});
 const run=request=>dispatchPrivateIssue({queue,lookup:async()=>({destination:{...expected,private:true,visibility:'private'},exhausted:true,pages}),expected,request,token,signal});
 try {
   await ingestClosedMetric({alarmHint:hint(),windowStart:start,now,metrics:{readClosedSum:async()=>1},queue});
   const old=run(async(_,{method})=>{
     if(method==='GET'){oldReading.resolve();await releaseOldRead.promise;return ok();}
     stalePosts++;throw new Error('unexpected stale post');
   });
   await oldReading.promise;
   clock+=31_000;
   const current=run(async(_,{method,body:requestBody})=>{
     if(method==='GET') return ok();
     posts++;body=JSON.parse(requestBody).body;newPosting.resolve();return newResponse.promise;
   });
   await newPosting.promise;
   releaseOldRead.resolve();
   assert.equal(await old,'held');
   assert.equal(stalePosts,0);
   newResponse.reject(new Error('synthetic lost response'));
   assert.equal(await current,'pending-readback');
   clock+=31_000;
   const row=inRepo(body);
   const readOnly=async(_,{method})=>{assert.equal(method,'GET');return ok();};
   pages=[[row],[{...row,issueNumber:9}]];
   assert.equal(await run(readOnly),'held');
   clock+=31_000;
   pages=[[],[row]];
   assert.equal(await run(readOnly),'linked');
   assert.equal(await run(readOnly),'idle');
   assert.equal(posts,1);
 } finally {queue.close();}
});
