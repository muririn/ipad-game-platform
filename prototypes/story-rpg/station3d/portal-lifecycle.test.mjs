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
