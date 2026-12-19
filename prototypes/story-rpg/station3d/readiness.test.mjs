import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { URL } from 'node:url';
import { test } from 'vitest';

const source=readFileSync(new URL('./compose.py',import.meta.url),'utf8');
const replacement=source.split('\n').find(line=>line.includes('swap(js," render(now);requestAnimationFrame(tick);",'));
assert.ok(replacement);
const tick=JSON.parse(replacement.substring(replacement.indexOf('","')+2,replacement.lastIndexOf(')')));

function fixture(){
 const state={hits:0,failures:0,requests:0,visible:'visible',paintable:true,box:{width:600,height:400},throwOnRender:false};
 const document={visibilityState:'visible'};
 const canvas={getBoundingClientRect:()=>state.box,checkVisibility:()=>state.paintable};
 const life={signal:{aborted:false}};
 const fn=vm.runInNewContext('(function(){let draws=0,frameId=0;return function(now,ctx,W,H){'+tick+'};})()',{
   document,canvas,life,getComputedStyle:()=>({visibility:state.visible}),
   render:()=>{if(state.throwOnRender)throw Error('render fault');},
   ready:()=>state.hits++,failed:()=>state.failures++,requestAnimationFrame:()=>++state.requests,tick:()=>{}
 });
 return {state,document,canvas,frame:(ctx={},w=600,h=400)=>fn(0,ctx,w,h)};
}
test('CSS hidden positive frames reset the consecutive count and ready fires once',()=>{
 const {state,frame}=fixture();
 state.visible='hidden';frame();frame();assert.equal(state.hits,0);
 state.visible='visible';frame();assert.equal(state.hits,0);
 state.visible='hidden';frame();
 state.visible='visible';frame();assert.equal(state.hits,0);
 frame();frame();assert.equal(state.hits,1);
});
test('zero layout, hidden document, missing context, and paintability reset consecutive frames; older bindings fall back',()=>{
 const {state,document,canvas,frame}=fixture();
 frame();state.box.width=0;frame();state.box.width=600;frame();assert.equal(state.hits,0);
 document.visibilityState='hidden';frame();document.visibilityState='visible';frame();assert.equal(state.hits,0);
 frame(null);frame();assert.equal(state.hits,0);
 state.paintable=false;frame();delete canvas.checkVisibility;frame();assert.equal(state.hits,0);
 frame();assert.equal(state.hits,1);
});
test('pre-ready fault still throws; post-ready fault reports failure without scheduling',()=>{
 const {state,frame}=fixture();
 frame();state.throwOnRender=true;assert.throws(()=>frame(),/render fault/);assert.equal(state.failures,0);
 state.throwOnRender=false;frame();assert.equal(state.hits,1);
 state.throwOnRender=true;const before=state.requests;frame();assert.equal(state.requests,before);assert.equal(state.failures,1);
});
