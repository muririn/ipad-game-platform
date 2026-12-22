import assert from 'node:assert/strict';
import {test} from 'vitest';
import {begin,initial,move,restore,stitch,tap} from './model.mjs';
function open(){let s=move(initial(),0,-1);s=tap(s,'shelf');s=move(s,0,1);for(let i=0;i<3;i++)s=move(s,1,0);return tap(s,'table');}
test('real room movement and reach; floor cells cannot clip into props',()=>{
 const s=initial();assert.equal(tap(s,'shelf'),s);const a=move(s,0,-1);assert.equal(move(a,1,0),a);assert.equal(open().phase,'table');
});
test('reject skip, other finger, and cancelled stroke; persistent prefix rejoins without duplicate patch',()=>{
 const r=begin(open(),4,0);let s=r.state;assert.equal(s.count,1);
 assert.equal(stitch(s,r.stroke,5,1),s);assert.equal(stitch(s,r.stroke,4,2),s);
 s=stitch(s,r.stroke,4,1);assert.equal(s.count,2);assert.equal(stitch(s,null,4,2),s);
 s=restore(JSON.parse(JSON.stringify(s)));assert.equal(begin(s,8,0).stroke,null);
 const next=begin(s,8,1);for(let j=2;j<6;j++)s=stitch(s,next.stroke,8,j);
 assert.equal(s.count,6);assert.equal(stitch(s,next.stroke,8,6),s);assert.equal(begin(s,9,5).stroke,null);
});
test('bad saves reset locally',()=>{
 const s=initial();for(const row of [{...s,count:2},{...s,x:4,z:2},{...open(),count:7}])assert.deepEqual(restore(row),s);
});
