import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {URL} from 'node:url';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {begin,tap,tick} from './rules.mjs';
import {makeGameSound} from './sound.mjs';

test('pagehide alone interrupts while document still visible; duplicate events and restart are safe',()=>{
  const element=()=>({children:[],dataset:{},append(x){this.children.push(x)},addEventListener(){},setAttribute(){}});
  const elements=new Map();
  const docEvents={},winEvents={},frames=new Set();
  const document={hidden:false,createElement:element,
    getElementById(id){if(!elements.has(id))elements.set(id,element());return elements.get(id)},
    addEventListener(name,callback){docEvents[name]=callback}};
  const window={addEventListener(name,callback){winEvents[name]=callback}};
  let frameId=0;
  const script=readFileSync(new URL('./index.html',import.meta.url),'utf8')
    .match(/<script type="module">([\s\S]+?)<\/script>/)[1].replace(/^import .*$/gm,'');
  runInNewContext(script,{document,window,begin,tap,tick,makeGameSound,performance:{now:()=>100},
    requestAnimationFrame(){frames.add(++frameId);return frameId},cancelAnimationFrame(id){frames.delete(id)}});
  const start=elements.get('start'), grid=elements.get('grid'), status=document.getElementById('status');
  start.onclick();
  assert.equal(grid.children.filter(cell=>cell.dataset.lit==='true').length,1);
  assert.equal(frames.size,1);
  winEvents.pagehide({persisted:true});
  assert.equal(document.hidden,false);
  assert.equal(frames.size,0);
  assert.ok(grid.children.every(cell=>cell.disabled&&cell.dataset.lit==='false'));
  assert.equal(start.disabled,false);
  assert.match(status.textContent,/中断/);
  document.hidden=true;
  docEvents.visibilitychange();
  assert.match(status.textContent,/中断/);
  document.hidden=false;
  docEvents.visibilitychange();
  start.onclick();
  assert.equal(elements.get('clock').textContent,30);
  assert.equal(frames.size,1);
  assert.equal(start.disabled,true);
  assert.equal(grid.children.filter(cell=>cell.dataset.lit==='true').length,1);
  document.hidden=true;
  docEvents.visibilitychange();
  assert.equal(frames.size,0);
  assert.match(status.textContent,/中断/);
});
