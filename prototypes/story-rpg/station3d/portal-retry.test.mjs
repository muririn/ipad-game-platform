import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import vm from 'node:vm';
import { test } from 'vitest';

const script=new vm.Script(readFileSync(new URL('./portal.js',import.meta.url),'utf8'));
function fixture(){
 const timers=new Map(),elements=new Map(),mounts=[];
 const get=id=>{
  if(!elements.has(id)){
   const listeners=new Map();
   const element={open:false,hidden:true,children:[],focus(){},showModal(){this.open=true;},
    close(){this.open=false;this.send('close');},append(x){this.children.push(x);},
    replaceChildren(){this.children=[];},
    addEventListener(t,f){listeners.set(t,f);},send(t){listeners.get(t)?.({preventDefault(){}});}};
   elements.set(id,element);
  }
  return elements.get(id);
 };
 let n=0;
 const context={document:{getElementById:get,createElement:()=>({})},
  window:{mountStation192(host,ready,fatal){const m={host,ready,fatal,disposed:0}; mounts.push(m);return ()=>m.disposed++;}},
  setTimeout(f){timers.set(++n,f);return n;},clearTimeout(i){timers.delete(i);}};
 script.runInNewContext(context);
 const send=id=>get(id).send('click');
 const expire=()=>{const [id,callback]=[...timers][0];timers.delete(id);callback();};
 return {get,send,expire,mounts,timers};
}
test('retry activation while already loading cannot replace an active render',()=>{
 const x=fixture();
 x.send('open-station-3d');x.send('station-retry');
 assert.equal(x.mounts.length,1);
 assert.equal(x.mounts[0].disposed,0);
});
test('one watchdog failure permits one manual retry and disregards a stale callback',()=>{
 const x=fixture();
 x.send('open-station-3d');
 const old=x.mounts[0];
 x.expire();
 assert.equal(x.get('station-retry').hidden,false);
 x.send('station-retry');
 x.send('station-retry');
 old.ready();
 assert.equal(x.mounts.length,2);
 assert.equal(x.timers.size,1);
 assert.equal(x.get('boot-192-status').hidden,false);
 x.mounts[1].ready();
 assert.equal(x.timers.size,0);
 assert.equal(x.get('boot-192-status').hidden,true);
 assert.equal(old.disposed,1);
});
test('delayed retry after closing the modal cannot mount a hidden render',()=>{
 const x=fixture();
 x.send('open-station-3d');x.expire();x.send('station-return');
 x.send('station-retry');
 assert.equal(x.mounts.length,1);
 assert.equal(x.timers.size,0);
 assert.equal(x.get('station-stage').children.length,0);
});
