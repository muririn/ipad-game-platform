import {test} from 'vitest';
import assert from 'node:assert/strict';
import {collect,count,deposits,initial,inRange,release} from './model.mjs';
test('collect four different stars, not remote or duplicated',()=>{
 let s=initial();assert.equal(release(s,true,'socket'),s);
 s=collect(s,0);assert.equal(collect(s,0),s);assert.equal(collect(s,4),s);assert.equal(collect(s,9),s);
 for(let i=1;i<4;i++)s=collect(s,i);
 assert.equal(count(s),4);assert.equal(s.lens,'ready');
});
test('actual attachment expands the border once; bad/cancelled actions do not consume',()=>{
 const s=[0,1,2,3].reduce(collect,initial());
 for(const args of [[false,'socket'],[true,'floor'],[true,'socket',true]])assert.equal(release(s,...args),s);
 const t=release(s,true,'socket');assert.equal(t.lens,'fitted');assert.equal(count(t),5);
 assert.equal(release(t,true,'socket'),t);
});
test('distance is exact boundary, remote star is newly reached',()=>{
 assert.ok(inRange(1.25,-1,'ready'));assert.ok(!inRange(1.250001,-1,'ready'));
 assert.ok(!inRange(...deposits[4],'ready'));assert.ok(inRange(...deposits[4],'fitted'));
});
