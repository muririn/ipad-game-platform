import {describe, expect, it} from 'vitest';
import {createFinale} from './finale.mjs';

const key='pico-finale-242-v1';
const clip={target:'clip',kind:'pointerup',visible:true,drag:0,x:-.95,z:7};
const seat={...clip,target:'seat',z:7.45};
function storage(initial = {}){
 const data=new Map(Object.entries(initial)),reads=[],writes=[];
 return {
  getItem(k){reads.push(k);return data.get(k)??null;},
  setItem(k,v){writes.push([k,v]);data.set(k,v);},
  data,reads,writes,
 };
}

describe('separate finale snapshot',()=>{
 it('does not touch a foreign checkpoint and never applies a second touch to the same object',()=>{
  const oldKey='paper-traveler-checkpoint-v1', old='{"chapter":"waiting-roof","place":"meet-near"}';
  const disk=storage({[oldKey]:old});
  const first=createFinale(disk);
  expect(first.snapshot()).toMatchObject({phase:'carrying',letter:'carried',lamp:false,reflection:false,persisted:false});
  expect(first.touch(seat)).toBeNull();
  expect(first.touch(clip)).toEqual({effect:'letter-settle',persisted:true});
  expect(first.touch(clip)).toBeNull();
  const second=createFinale(disk);
  expect(second.snapshot()).toMatchObject({phase:'placed',letter:'on-seat',lamp:true,reflection:false,persisted:true});
  expect(second.touch(seat)).toEqual({effect:'seat-reflection',persisted:true});
  expect(second.touch(seat)).toBeNull();
  expect(createFinale(disk).snapshot()).toMatchObject({phase:'revealed',lamp:true,reflection:true,persisted:true});
  expect(disk.reads).toEqual([key,key,key]);
  expect(disk.writes).toEqual([
   [key,'{"v":1,"phase":"placed"}'],
   [key,'{"v":1,"phase":"revealed"}'],
  ]);
  expect(disk.data.get(oldKey)).toBe(old);
 });

 it.each([
  ['wrong pointer phase',{kind:'pointerdown'}],
  ['hidden marker',{visible:false}],
  ['too far',{z:5.9}],
  ['moved through drag threshold',{drag:13}],
  ['not finite',{x:NaN}],
  ['invalid drag',{drag:-1}],
 ])('rejects %s without writing',(_,edit)=>{
  const disk=storage();
  const finale=createFinale(disk);
  expect(finale.touch({...clip,...edit})).toBeNull();
  expect(disk.writes).toHaveLength(0);
 });

 it.each(['invalid-json','{"v":2,"phase":"revealed"}','{"v":1,"phase":"revealed","extra":true}','x'.repeat(81)])('ignores corrupt or unsupported saved sample %s',(raw)=>{
  const disk=storage({[key]:raw});
  expect(createFinale(disk).snapshot()).toMatchObject({phase:'carrying',persisted:false});
  expect(disk.writes).toHaveLength(0);
 });

 it('stays playable when storage throws and stops after explicit leave',()=>{
  const denied=()=>{throw new Error('no storage');};
  const finale=createFinale({getItem:denied,setItem:denied});
  expect(finale.touch(clip)).toEqual({effect:'letter-settle',persisted:false});
  expect(finale.leave()).toMatchObject({phase:'placed',active:false});
  expect(finale.touch(seat)).toBeNull();
 });
});
