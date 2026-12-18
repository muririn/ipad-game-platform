import { URL } from 'node:url';
import test from 'node:test';import assert from 'node:assert/strict';import{readFileSync}from'node:fs';import{runInNewContext}from'node:vm';
test('standalone canvas renders and click controls can solve',()=>{
 const nodes=new Map();let rendered=0;
 const ctx=new Proxy({}, {get:(_,k)=>k==='fill'?()=>{rendered++;}:()=>{}});
 function query(sel){if(!nodes.has(sel))nodes.set(sel,{handlers:{},getContext:()=>ctx,addEventListener(n,cb){this.handlers[n]=cb;},click(){this.handlers.click?.();},textContent:''});return nodes.get(sel);}
 const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
 const script=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
 runInNewContext(script,{document:{querySelector:query},addEventListener:()=>{}});
 assert.ok(rendered>=40);
 query('#lamp').click();
 query('#handle').click();query('#handle').click();
 for(let i=0;i<3;i++)query('#cw').click();
 query('#select').click();query('#ccw').click();query('#ccw').click();query('#door').click();
 assert.match(query('#note').textContent,/脱出成功/);
 assert.equal(query('#emblem').hidden,true);
 for(let i=0;i<3;i++)query('#left').click();
 assert.equal(query('#emblem').hidden,false);
 query('#emblem').click();
 assert.match(query('#note').textContent,/完全クリア/);
 query('#again').click(); assert.equal(query('#emblem').hidden,true);
 assert.match(query('#note').textContent,/ランプ/);
});
