import {simulate} from './balance.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
const {initial,evolve,rate,TARGET,multiplier}=runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1]+'\n({initial,evolve,rate,TARGET,multiplier})');
test('first tap +1; machine costs 8 and starts automatic production',()=>{let s=evolve(initial(),'tap');assert.equal(s.dust,1);assert.equal(evolve(s,'buy'),s);for(let i=0;i<7;i++)s=evolve(s,'tap');s=evolve(s,'buy');assert.equal(s.dust,0);assert.equal(rate(s),2);});
test('active routes reach first galaxy in 2–3 minutes with a meaningful early tradeoff',()=>{
 const lean=simulate('lean'), growth=simulate('growth');
 assert(lean.ignition<growth.ignition);
 assert(growth.galaxy<lean.galaxy);
 for(const result of [lean,growth]){
  assert(result.high>result.ignition);
  assert(result.galaxy>=120&&result.galaxy<=180);
 }
 const reset=evolve({...initial(),dust:TARGET},'reset');
 assert.equal(reset.galaxies,1);
 assert.equal(evolve(reset,'tap').dust,2);
 console.log({lean,growth});
});
test('tap-only can finish but efficient automation pays; passive machine accumulates independently',()=>{
 const tap=simulate('tap',2500), passive=simulate('passive',2500), managed=simulate('passive-managed',2500);
 assert(tap.galaxy>10*simulate('growth').galaxy);
 assert(passive.dust>4000);
 assert.equal(passive.ignition,null);
 assert(managed.galaxy>simulate('lean').galaxy&&managed.galaxy<210);
 console.log({tap,passive,managed});
});
test('background accrual clamps to sixty sec and dependency-free artifact',()=>{const s={...initial(),generators:1};assert.deepEqual(evolve(s,'tick',3600),evolve(s,'tick',60));assert.doesNotMatch(html,/(?:href|src)="|fetch\(|localStorage/);assert.match(html,/min-height:54px/);});
