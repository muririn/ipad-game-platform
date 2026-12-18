import {readFileSync} from 'node:fs';
import {URL} from 'node:url';
import {runInNewContext} from 'node:vm';
import {describe, expect, it} from 'vitest';
import {createFinale} from './finale.mjs';

const key='pico-finale-242-v1';
const game=readFileSync(new URL('./game.mjs',import.meta.url),'utf8')
 .replace("import {createFinale} from './finale.mjs';",'');

function stage(w,h){
 const idle=()=>{};
 const canvas={
  clientWidth:w,clientHeight:h,
  getBoundingClientRect:()=>({left:0,top:0,width:w,height:h}),
  getContext:()=>new Proxy({
   createLinearGradient:()=>({addColorStop:idle}),
   measureText:()=>({width:48}),
  },{get(obj,k){return obj[k]??idle;}}),
 };
 const act={dataset:{}}, nodes=new Map([['view',canvas],['act',act]]);
 const storage=new Map([['older-save','unchanged']]), writes=[];
 const sandbox={
  canvas,createFinale,addEventListener:idle,requestAnimationFrame:()=>1,cancelAnimationFrame:idle,
  devicePixelRatio:1,
  document:{hidden:false,addEventListener:idle,getElementById(id){
   if(!nodes.has(id))nodes.set(id,{style:{setProperty:idle},focus:idle});
   return nodes.get(id);
  }},
  localStorage:{getItem:k=>storage.get(k)??null,setItem(k,value){
   storage.set(k,value);writes.push(JSON.parse(value).phase);
  }},
 };
 runInNewContext(game+"\nglobalThis.frame=()=>{door=true;x=-.26;z=7.2;render();status()};",sandbox);
 sandbox.frame();
 return {frame:sandbox.frame,canvas,act,storage,writes};
}

describe('finale input follows painted scene objects',()=>{
 it.each([
  [320,650,98.7643,307.6658,113.8408,321.7859],
  [820,1180,253.0836,550.4375,291.7171,586.6202],
  [1180,820,462.5317,380.2069,492.58,408.3490],
 ])('%i x %i: placing the letter does not make a held pointer sit down',(w,h,cx,cy,sx,sy)=>{
  const {frame,canvas,act,storage,writes}=stage(w,h);
  // Coordinates measured from the center of the rendered polygons, not the text labels.
  const seat={pointerId:7,clientX:sx,clientY:sy}, clip={pointerId:8,clientX:cx,clientY:cy};
  canvas.onpointerdown(seat);
  act.onclick({detail:0}); // Keyboard-generated click on the real auxiliary input handler.
  frame();
  canvas.onpointerup(seat);
  expect(writes).toEqual(['placed']);
  canvas.onpointerdown(clip);
  canvas.onpointerup(clip);
  expect(writes).toEqual(['placed']);
  canvas.onpointerdown(seat);
  canvas.onpointercancel(seat);
  canvas.onpointerup(seat);
  expect(writes).toEqual(['placed']);
  canvas.onpointerdown(seat);
  canvas.onpointerup(seat);
  expect(writes).toEqual(['placed','revealed']);
  expect(storage.get(key)).toBe('{"v":1,"phase":"revealed"}');
  expect(storage.get('older-save')).toBe('unchanged');
 });
});
