import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
const source=readFileSync(new URL('./portal.js',import.meta.url),'utf8');
function fixture(mountStation192){
 const nodes=new Map(),timer=new Map();let sequence=0;
 const el=id=>{
  if(!nodes.has(id))nodes.set(id,{handlers:{},open:false,children:[],addEventListener(k,f){this.handlers[k]=f},showModal(){this.open=true},focus(){},append(c){this.children.push(c)},replaceChildren(){this.children=[]}});
  return nodes.get(id);
 };
 const window={mountStation192};
 runInNewContext(source,{document:{getElementById:el,createElement:()=>({})},window,
  setTimeout(f,ms){assert.equal(ms,4000);timer.set(++sequence,f);return sequence;},clearTimeout:id=>timer.delete(id)});
 const click=id=>el(id).handlers.click();
 click('open-station-3d');
 const expectCode=code=>{
  assert.match(el('boot-192-status-copy').textContent,new RegExp(code));
  assert.equal(el('station-retry').hidden,false);
  assert.equal(el('station-stage').children.length,0);
  assert.equal(timer.size,0);
 };
 return {expectCode,window,click,timer,timeout:()=>[...timer.values()][0]()};
}
test('missing renderer has its own code and late registration does not auto retry',()=>{
 const f=fixture();let mounts=0;
 f.window.mountStation192=()=>mounts++;
 f.timeout();f.expectCode('M1');assert.equal(mounts,0);
 f.click('station-retry');assert.equal(mounts,1);
});
test('registered renderer with no Ready times out with a distinct code',()=>{
 const f=fixture(()=>{});
 f.timeout();f.expectCode('T1');
});
test('initial render exceptions do not disclose exception details',()=>{
 const f=fixture(()=>{throw Error('private detail');});
 f.expectCode('I1');
});
test('after-Ready failure shows the runtime diagnostic and can retry',()=>{
 let crash,attempts=0;
 const f=fixture((_host,ready,fail)=>{attempts++;crash=fail;ready();});
 crash();f.expectCode('R1');f.click('station-retry');
 assert.equal(attempts,2);assert.equal(f.timer.size,0);
});
