import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fresh,cost,knead,tick,upgrade} from './rules.mjs';
test('manual bread starts at one and 24 bakes earn a bonus',()=>{
 let s=fresh();assert.equal(knead(s).bread,1);assert.equal(upgrade(s),s);
 for(let n=0;n<24;n++)s=knead(s);
 assert.equal(s.bread,30);assert.equal(s.bursts,1);assert.equal(s.batch,0);
});
test('an attentive player hits ≥100 bread/sec inside two minutes',()=>{
 let s=fresh();for(let n=0;n<6;n++)s=knead(s);s=upgrade(s);
 for(let t=1;t<=120&&cost(s)!==null;t++){
  s=tick(s,1000);s=upgrade(s);
 }
 assert.equal(s.rate,150);assert.equal(cost(s),null);assert.equal(upgrade(s),s);
 assert.deepEqual(fresh(),{bread:0,total:0,rate:0,level:0,batch:0,bursts:0});
});
test('background jump does not grant offline windfall',()=>{
 assert.equal(tick(tick(fresh(),-1),1000).bread,0);
 assert.equal(tick({...fresh(),rate:1},120_000).bread,2);
});
test('mixer wins early production; saving wins the oven race',async()=>{
 const {buyOven}=await import('./rules.mjs');
 let base=fresh();
 for(let n=0;n<6;n++)base=knead(base);
 base=upgrade(base);
 function compare(kind){
  let s=base, ovenAt=null, total30=null, completeAt=null;
  for(let t=1;t<=120;t++){
   s=tick(s,1000);
   if(kind==='always'||(kind==='save'&&s.level>=3))s=upgrade(s);
   else if(kind==='save')s=buyOven(s);
   if(t===30)total30=s.total;
   if(ovenAt===null&&s.level>=3)ovenAt=t;
   if(completeAt===null&&s.level===6)completeAt=t;
  }
  return {ovenAt,total30,completeAt,total120:s.total};
 }
 const a=compare('always'),b=compare('save'),c=compare('none');
 console.log({always:a,save:b,noFurtherUpgrades:c,noAutomationManualTapPerSec:150});
 assert.ok(a.total30>b.total30&&b.total30===c.total30);
 assert.ok(b.ovenAt<a.ovenAt&&b.completeAt<a.completeAt);
 assert.ok(c.ovenAt===null&&c.completeAt===null);
});
