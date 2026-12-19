import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { URL } from 'node:url';
import { test } from 'vitest';

const game=readFileSync(new URL('./game.js',import.meta.url),'utf8');
const close=game.match(/^function close\(\)\{[^\n]+\}$/m)?.[0];
assert.ok(close,'Game close handler not found');
const invoke=new vm.Script(close+'\nclose();');
for(const [origin,expected] of Object.entries({body:'pad',html:'pad',act:'act',menu:'menu',hidden:'pad',disabled:'pad',detached:'pad',absent:'pad'})){
 test('restores game input focus after closing dialog: '+origin,()=>{
  const focus=[];
  const make=(id,attrs)=>({...attrs,focus:({preventScroll})=>focus.push([id,preventScroll])});
  const pad=make('pad'),body=make('body'),html=make('html');
  const modal={hidden:false};
  const returnFocus=origin==='absent'?null:({body,html}[origin]??make(origin,{hidden:origin==='hidden',disabled:origin==='disabled'}));
  const context={state:'modal',returnFocus,document:{body,documentElement:html,contains:()=>origin!=='detached'},el:id=>({modal,pad})[id],clear(){},hud(){}};
  invoke.runInNewContext(context);
  assert.equal(context.state,'play');
  assert.equal(modal.hidden,true);
  assert.deepEqual(focus,[[expected,true]]);
 });
}
