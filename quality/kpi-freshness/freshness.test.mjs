import {test} from 'vitest';
import assert from 'node:assert/strict';
import {dailyCoverage,freshnessLimitMs,initialFreshness,reduceFreshness} from './freshness.mjs';
const idle=Array(6).fill('idle');
const tick=(s,at)=>reduceFreshness(s,{type:'tick',at}).state;
const success=(s,at,observed,slots=idle)=>reduceFreshness(s,{type:'fetched',at,observation:{at:observed,slots}}).state;
test('six measured idle slots are zero; exactly 40min stays known, +1ms is unknown',()=>{
 const s=success(initialFreshness(),1000,1000);
 assert.deepEqual(s.display,{state:'observed',active:0});
 assert.deepEqual(tick(s,1000+freshnessLimitMs).display,{state:'observed',active:0});
 const x=tick(s,1001+freshnessLimitMs);
 assert.deepEqual(x.display,{state:'unknown',reason:'update_delayed'});
 assert.equal(x.outageSince,1001+freshnessLimitMs);
});
test('successful re-fetch of old observation does not revive freshness',()=>{
 const s=success(initialFreshness(),1000,900);
 const x=success(s,10000+freshnessLimitMs,900);
 assert.equal(x.lastSuccessfulFetchAt,10000+freshnessLimitMs);
 assert.equal(x.lastObservation.at,900);
 assert.equal(x.display.reason,'update_delayed');
 assert.equal(x.notice.since,901+freshnessLimitMs);
});
test('failed or incomplete collection has no active number; retry does not double-notify; recovery visible',()=>{
 let s=success(initialFreshness(),100,99);
 s=reduceFreshness(s,{type:'fetch_failed',at:101}).state;
 assert.deepEqual(s.display,{state:'unknown',reason:'collection_failed'});
 assert.equal(s.lastSuccessfulFetchAt,100);
 assert.equal(s.notice.kind,'outage');
 s=success(s,102,101,['busy']);
 assert.equal(s.display.reason,'missing_or_invalid_observation');
 assert.equal(s.notice,null);
 assert.equal(s.lastSuccessfulFetchAt,102);
 assert.equal(s.lastObservation.at,99);
 s=success(s,120,110,['busy',...idle.slice(0,5)]);
 assert.deepEqual(s.display,{state:'observed',active:1});
 assert.deepEqual(s.notice,{kind:'recovered',at:120,durationMs:19});
 assert.equal(tick(s,121).notice,null);
 assert.equal(reduceFreshness(s,{type:'fetch_failed',at:122}).state.notice.kind,'outage');
});
test('malformed, out-of-order, future or conflicting samples cannot produce zero',()=>{
 const s=success(initialFreshness(),100,99);
 assert.equal(reduceFreshness(s,{type:'fetch_failed',at:99}).accepted,false);
 for(const [at,slots] of [[101,idle],[98,idle],[99,['busy',...idle.slice(0,5)]],[99,[null,...idle.slice(0,5)]],[99,Array(6)]]){
  assert.equal(success(s,100,at,slots).display.state,'unknown');
 }
});
test('daily measurement uses all six slots over whole UTC day; missing is not zero',()=>{
 const expected=6*86400;
 assert.deepEqual(dailyCoverage(undefined),{expectedSlotSeconds:expected,measuredSlotSeconds:null,
  unmeasuredSlotSeconds:null,coverage:null});
 assert.equal(dailyCoverage(0).unmeasuredSlotSeconds,expected);
 assert.equal(dailyCoverage(expected/4).coverage,.25);
 assert.equal(dailyCoverage(expected+1).coverage,null);
});

test('first healthy wake after an unobserved timed gap preserves recovery duration',()=>{
 const s=success(initialFreshness(),100,99);
 const t=99+freshnessLimitMs+2000;
 const recovered=success(s,t,t-1);
 assert.deepEqual(recovered.notice,{kind:'recovered',at:t,durationMs:1999});
 assert.equal(recovered.display.state,'observed');
});
test('successful transport carrying a pre-outage sample is not source recovery',()=>{
 const start=Date.parse('2026-12-18T17:00:00Z'),m=60000;
 let s=success(initialFreshness(),start,start);
 s=reduceFreshness(s,{type:'fetch_failed',at:start+30*m}).state;
 s=success(s,start+31*m,start);
 assert.deepEqual(s.display,{state:'unknown',reason:'awaiting_new_observation'});
 assert.equal(s.lastSuccessfulFetchAt,start+31*m);
 assert.equal(s.lastObservation.at,start);
 assert.equal(s.notice,null);
 s=success(s,start+32*m,start+29*m);
 assert.deepEqual(s.display,{state:'unknown',reason:'awaiting_new_observation'});
 assert.equal(s.notice,null);
 s=success(s,start+33*m,start+30*m);
 assert.deepEqual(s.display,{state:'observed',active:0});
 assert.deepEqual(s.notice,{kind:'recovered',at:start+33*m,durationMs:3*m});
});

for(const [name,event,loseObservation] of [
 ['tick',{type:'tick',at:1800001},false],
 ['same observation',{type:'fetched',at:1800001,observation:{at:1,slots:Array(6).fill('idle')}},false],
 ['fresh observation',{type:'fetched',at:1800001,observation:{at:1800000,slots:Array(6).fill('idle')}},false],
 ['missing whole observation',{type:'fetched',at:1800001,observation:{at:1800000,slots:Array(6).fill('idle')}},true],
]){
 test('corrupt persisted current endpoints: '+name,()=>{
  const loaded=reduceFreshness(initialFreshness(),{
   type:'fetched',at:1,observation:{at:1,slots:Array(6).fill('idle')},
  }).state;
  const corrupt=JSON.parse(JSON.stringify(loaded));
  if(loseObservation)corrupt.lastObservation=null;
  else delete corrupt.lastObservation.slots;
  const saved=JSON.stringify(corrupt);
  const result=reduceFreshness(corrupt,event);
  assert.equal(result.accepted,false);
  assert.equal(result.state,corrupt);
  assert.deepEqual(result.display,{state:'unknown',reason:'invalid_persisted_observation'});
  assert.equal(JSON.stringify(corrupt),saved);
 });
}

test('inconsistent persisted time bounds must not show measured zero',()=>{
 const loaded=success(initialFreshness(),100,99);
 for(const corrupt of [
  {...loaded,lastObservation:{...loaded.lastObservation,at:102}},
  {...loaded,lastSuccessfulFetchAt:103},
  {...loaded,lastSuccessfulFetchAt:98},
  {...loaded,lastSuccessfulFetchAt:null},
 ]){
  const result=reduceFreshness(corrupt,{type:'tick',at:101});
  assert.equal(result.accepted,false);
  assert.equal(result.state,corrupt);
  assert.deepEqual(result.display,{state:'unknown',reason:'invalid_persisted_observation'});
 }
});

test('rejects invalid restored fetch state before a new response can mask it',()=>{
 const fresh={type:'fetched',at:104,observation:{at:104,slots:idle}};
 for(const overrides of [{latestFetch:'unknown'},{latestFetch:undefined},
  {latestFetch:'incomplete'},{latestFetch:'none',lastSuccessfulFetchAt:101}]){
  const malformed=JSON.parse(JSON.stringify({...initialFreshness(),at:101,...overrides}));
  const before=JSON.stringify(malformed);
  const result=reduceFreshness(malformed,fresh);
  assert.equal(result.accepted,false);
  assert.equal(result.state,malformed);
  assert.deepEqual(result.display,{state:'unknown',reason:'invalid_persisted_observation'});
  assert.equal(JSON.stringify(malformed),before);
 }
});

test('restored outage and recovery chronology is validated without rewriting the checkpoint',()=>{
 const fetched=at=>({type:'fetched',at,observation:{at,slots:idle}});
 const initial=initialFreshness();
 assert.equal(reduceFreshness(initial,fetched(100)).accepted,true);
 const prior=reduceFreshness(initial,{type:'fetch_failed',at:100}).state;
 for(const overrides of [{outageSince:1000},{outageSince:'100'},{outageSince:-1},
  {lastRecovery:{at:101,durationMs:1}},{lastRecovery:{at:50,durationMs:51}},
  {lastRecovery:{at:100,durationMs:1},outageSince:99}]){
  const saved={...prior,...overrides}, before=JSON.stringify(saved);
  const result=reduceFreshness(saved,fetched(110));
  assert.equal(result.accepted,false);
  assert.equal(result.state,saved);
  assert.deepEqual(result.display,{state:'unknown',reason:'invalid_persisted_observation'});
  assert.equal(JSON.stringify(saved),before);
 }
 const persisted=JSON.parse(JSON.stringify(prior));
 const normal=reduceFreshness(persisted,fetched(110));
 assert.equal(normal.accepted,true);
 assert.deepEqual(normal.state.notice,{kind:'recovered',at:110,durationMs:10});
 const instant=reduceFreshness(persisted,fetched(100));
 assert.deepEqual(instant.state.notice,{kind:'recovered',at:100,durationMs:0});
 const failedAgain=reduceFreshness(instant.state,{type:'fetch_failed',at:100});
 assert.equal(failedAgain.accepted,true);
 assert.equal(failedAgain.state.lastRecovery.at,failedAgain.state.outageSince);
 const restarted=reduceFreshness(JSON.parse(JSON.stringify(failedAgain.state)),fetched(101));
 assert.equal(restarted.accepted,true);
 assert.deepEqual(restarted.state.notice,{kind:'recovered',at:101,durationMs:1});
});
