import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { expect, test } from 'vitest';
const source=readFileSync(new URL('./portal.js',import.meta.url),'utf8');

test('a failed mount cannot settle or dispose a later retry',()=>{
 const nodes=new Map(),timers=new Map(),mounts=[];
 let seq=0,disposed=0;
 const get=id=>{
  if(!nodes.has(id))nodes.set(id,{on:{},children:[],addEventListener(k,f){this.on[k]=f},focus(){},
   append(x){this.children.push(x)},replaceChildren(){this.children=[]},showModal(){this.open=true},close(){this.open=false;this.on.close()}});
  return nodes.get(id);
 };
 const document={getElementById:get,createElement:()=>({})};
 const window={mountStation192(host,ready,failed){
  mounts.push({host,ready,failed});if(mounts.length===1)throw Error('synthetic mount fault');
  return ()=>disposed++;
 }};
 runInNewContext(source,{document,window,setTimeout:f=>{timers.set(++seq,f);return seq},clearTimeout:id=>timers.delete(id)});
 const click=id=>get(id).on.click();
 click('open-station-3d');expect(get('station-retry').hidden).toBe(false);
 const old=mounts[0];
 click('station-retry');
 old.ready();old.failed();
 expect(get('station-stage').children[0]).toBe(mounts[1].host);
 expect(get('boot-192-status').hidden).toBe(false);
 expect(timers.size).toBe(1);
 expect(disposed).toBe(0);
 mounts[1].ready();
 expect(get('boot-192-status').hidden).toBe(true);
 expect(timers.size).toBe(0);
 click('station-return');expect(disposed).toBe(1);expect(get('station-stage').children.length).toBe(0);
});

test('a late renderer starts only when Retry is pressed after the watchdog',()=>{
 const nodes=new Map();
 let watchdog,mounted=0;
 const get=id=>{
  if(!nodes.has(id))nodes.set(id,{on:{},children:[],addEventListener(k,f){this.on[k]=f},focus(){},
   append(x){this.children.push(x)},replaceChildren(){this.children=[]},showModal(){this.open=true}});
  return nodes.get(id);
 };
 const window={};
 runInNewContext(source,{
  document:{getElementById:get,createElement:()=>({})},window,
  setTimeout(fn,delay){expect(delay).toBe(4000);watchdog=fn;return 1;},clearTimeout(){},
 });
 get('open-station-3d').on.click();
 const old=get('station-stage').children[0];
 expect(get('station-retry').hidden).toBe(true);
 watchdog();
 expect(get('station-retry').hidden).toBe(false);
 expect(get('station-stage').children.length).toBe(0);
 window.mountStation192=(host,ready)=>{expect(host===old).toBe(false);mounted++;ready();};
 expect(mounted).toBe(0);
 get('station-retry').on.click();
 expect(mounted).toBe(1);
 expect(get('boot-192-status').hidden).toBe(true);
});

test.each(['cancel', 'close'])('retry releases its resize observer and listener on %s', exit=>{
 const nodes=new Map(),timers=new Map(),observers=new Set();
 const viewport=new globalThis.EventTarget();
 let seq=0, attempts=0, resizeCalls=0;
 const get=id=>{
  if(!nodes.has(id))nodes.set(id,{on:{},children:[],addEventListener(k,f){this.on[k]=f},focus(){},
   append(x){this.children.push(x)},replaceChildren(){this.children=[]},showModal(){this.open=true},close(){this.open=false;this.on.close()}});
  return nodes.get(id);
 };
 const window={mountStation192(_host,ready){
  if(++attempts===1)throw Error('synthetic mount fault before registration');
  const lifecycle=new globalThis.AbortController(),observer={};
  observers.add(observer);
  viewport.addEventListener('resize',()=>resizeCalls++,{signal:lifecycle.signal});
  ready();
  return ()=>{lifecycle.abort();observers.delete(observer)};
 }};
 runInNewContext(source,{
  document:{getElementById:get,createElement:()=>({})},window,
  setTimeout(fn){timers.set(++seq,fn);return seq;},clearTimeout:id=>timers.delete(id),
 });
 get('open-station-3d').on.click();
 expect(get('station-retry').hidden).toBe(false);
 expect(timers.size).toBe(0);
 get('station-retry').on.click();
 expect(get('boot-192-status').hidden).toBe(true);
 expect(observers.size).toBe(1);
 viewport.dispatchEvent(new globalThis.Event('resize'));
 expect(resizeCalls).toBe(1);
 const portal=get('station-portal');
 if(exit==='cancel')portal.on.cancel({preventDefault(){}});
 else portal.close();
 expect(portal.open).toBe(false);
 expect(get('station-stage').children.length).toBe(0);
 expect(timers.size).toBe(0);
 expect(observers.size).toBe(0);
 viewport.dispatchEvent(new globalThis.Event('resize'));
 expect(resizeCalls).toBe(1);
});
