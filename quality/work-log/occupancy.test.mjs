import {test} from 'vitest';
import assert from 'node:assert/strict';
import {occupancy} from './occupancy.mjs';
const t=n=>new Date(Date.UTC(2026,11,18,15,0,n)).toISOString().replace('.000Z','Z');
const span=(slot,state,start,end,more={})=>({slot,state,start:t(start),end:t(end),issue:220,...more});
test('clip, duplicate fetch, same slot overlap, concurrent slot and 6-slot conservation',()=>{
  const a=span(0,'active',-10,20),b=span(0,'active',10,35),c=span(1,'active',0,30);
  const first=occupancy([a,b,c,{...a}],t(0),t(30));
  assert.deepEqual(first,occupancy([c,b,a],t(0),t(30)));
  assert.equal(first.capacity,180);
  assert.equal(first.total.active,60);
  assert.equal(first.total.unknown,120);
  assert.equal(Object.values(first.total).reduce((a,b)=>a+b),first.capacity);
});
test('missing date remains unmeasured, never idle or wait; conflicting intervals also unknown',()=>{
  const incomplete=span(0,'waiting',0,0,{end:null,reason:'ci'});
  const active=span(1,'active',0,15);
  const waiting=span(1,'waiting',10,25,{reason:'ci'});
  const result=occupancy([incomplete,active,waiting],t(0),t(30));
  assert.equal(result.total.active,10);
  assert.equal(result.total['wait:ci'],10);
  assert.equal(result.total.unknown,160);
  assert.equal(result.total.idle,0);
});
test('miss needs explicit idle and distinct independently ready Issue; wait reasons and anonymous links',()=>{
  const missing=span(0,'idle',0,10);
  const miss=span(0,'idle',10,20,{readyIssue:117});
  const ci=span(1,'waiting',0,20,{reason:'ci'});
  const external=span(5,'waiting',0,25,{reason:'approval',secret:'UNPUBLISHED'});
  const result=occupancy([missing,miss,ci,external],t(0),t(30));
  assert.equal(result.total.missed,10);
  assert.equal(result.total.idle,10);
  assert.deepEqual(result.longest,{reason:'wait:approval',seconds:25});
  assert.deepEqual(result.evidence,['#117','#220']);
  assert.ok(!JSON.stringify(result).includes('UNPUBLISHED'));
});
test('24h empty snapshot is no observed time, not downtime',()=>{
  const result=occupancy([],t(0),'2026-12-19T15:00:00Z');
  assert.equal(result.capacity,518400);
  assert.equal(result.total.unknown,result.capacity);
  assert.equal(result.coverage,0);
});

test('observed handoff and launch are distinct wait reasons, not allocation gaps',()=>{
  const beforeAssignment=span(0,'waiting',0,7,{reason:'handoff'});
  const beforeLaunch=span(0,'waiting',7,10,{reason:'launch'});
  const noStart=span(0,'waiting',10,15,{reason:'launch',start:null});
  const result=occupancy([beforeLaunch,beforeAssignment,noStart,beforeAssignment],t(0),t(20));
  assert.equal(result.measured,10);
  assert.equal(result.total['wait:handoff'],7);
  assert.equal(result.total['wait:launch'],3);
  assert.equal(result.total.unknown,110);
  assert.equal(result.total.missed,0);
  assert.deepEqual(result.longest,{reason:'wait:handoff',seconds:7});
});

test('only the conflicting overlap becomes unknown, including nested rows',()=>{
 const a=span(0,'active',0,20), b=span(0,'active',10,30,{issue:117});
 const nested=span(0,'active',12,18,{issue:99});
 const result=occupancy([a,{...a},b,nested],t(0),t(30));
 assert.deepEqual(result,occupancy([nested,b,a],t(0),t(30)));
 assert.equal(result.total.active,20);
 assert.equal(result.total.unknown,160);
 assert.deepEqual(result.evidence,['#117','#220']);
 const touching=occupancy([a,span(0,'active',20,30,{issue:117})],t(0),t(30));
 assert.equal(touching.total.active,30);
 assert.equal(touching.total.unknown,150);
});

test('identical missed-work receipts count once but reversed reference roles conflict',()=>{
 const a=span(0,'idle',0,10,{readyIssue:117});
 const b=span(0,'idle',0,10,{issue:117,readyIssue:220});
 const duplicate=occupancy([a,{...a}],t(0),t(30));
 assert.deepEqual(duplicate,occupancy([a],t(0),t(30)));
 assert.equal(duplicate.total.missed,10);
 assert.deepEqual(duplicate.evidence,['#117','#220']);
 const conflict=occupancy([a,b],t(0),t(30));
 assert.deepEqual(conflict,occupancy([b,a],t(0),t(30)));
 assert.equal(conflict.total.missed,0);
 assert.equal(conflict.total.unknown,180);
 assert.deepEqual(conflict.evidence,[]);
});
