import assert from 'node:assert/strict';
import {test} from 'vitest';
import {balanced,initial,key,moment,move,panHeight,restore,slots,touch} from './model.mjs';
const at=(s,x,z)=>({...s,x,z});
test('exactly two mirror solutions balance both weights',()=>{
 const valid=[];
 for(const wood of slots)for(const iron of slots)if(wood!==iron&&balanced({...initial(),wood,iron}))valid.push([wood,iron]);
 assert.deepEqual(valid,[['leftOuter','rightInner'],['rightOuter','leftInner']]);
});
test('walk, tap, occupied rejection, home return, correction and one discovery',()=>{
 const s=initial();assert.equal(touch(s,'wood'),s);assert.equal(move(s,1,1),s);
 const near=move(s,0,-1);assert.equal(move(near,1,0),near);
 const held=touch(near,'wood');assert.equal(held.held,'wood');assert.equal(touch(held,'wood').held,null);assert.equal(touch(touch(held,'wood'),'wood').held,'wood');
 const left=touch(at(held,2,2),'leftOuter');const holding=touch(at(left,2,3),'iron');
 const occupied=at(holding,2,2);assert.equal(touch(occupied,'leftOuter'),occupied);
 const wrong=touch(at(holding,5,2),'rightOuter');assert.equal(moment(wrong),2);
 const locked=at(wrong,4,2);assert.equal(touch(locked,'drawer'),locked);
 const saved=restore(JSON.parse(JSON.stringify(wrong)));const again=touch(saved,'rightOuter');assert.equal(again.held,'iron');
 const even=touch(at(again,4,2),'rightInner');assert.equal(balanced(even),true);
 const done=touch(even,'drawer');assert.equal(done.discovered,true);
 const reload=restore(JSON.parse(JSON.stringify(done)));assert.deepEqual(reload,done);assert.equal(moment(reload),0);assert.equal(touch(reload,'drawer'),reload);
});
test('invalid positions or contents are rejected only in prototype schema',()=>{
 const s=initial();assert.equal(key,'ipad-game.station3d.balance-284.v1');
 for(const bad of [null,{...s,x:9},{...s,x:1,z:1},{...s,wood:'leftInner',iron:'leftInner'},{...s,held:'iron',wood:'held'}])assert.deepEqual(restore(bad),s);
});

test('heavier side sinks and balanced pans are level',()=>{assert.ok(panHeight(5,2)<panHeight(2,2));assert.ok(panHeight(2,-2)<panHeight(5,-2));assert.equal(panHeight(2,0),panHeight(5,0));});
