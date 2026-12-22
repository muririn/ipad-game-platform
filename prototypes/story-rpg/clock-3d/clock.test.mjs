import {test} from 'vitest';
import assert from 'node:assert/strict';
import {mark,puzzle} from './clock.mjs';
const near={x:1,z:1},far={x:0,z:0},up=[0,-51],quarter=[51,0],forty=[-43,25];
test('paper is earned by walking; clock requires the paper, proximity and the visible hand',()=>{
 const p=puzzle();assert.equal(p.pick(far,near),false);assert.equal(p.start(near,near,1,...up),false);assert.equal(p.pick(near,near),true);assert.equal(p.start(far,near,1,...up),false);assert.equal(p.start(near,near,1,...quarter),false);assert.equal(p.start(near,near,1,...up),true);assert.equal(mark(...forty),8);
});
test('only captured pointer can change, cancel or commit; cancellation rolls back',()=>{
 const p=puzzle();p.pick(near,near);p.start(near,near,1,...up);assert.equal(p.start(near,near,2,...up),false);p.move(2,...forty);assert.equal(p.value().tick,0);assert.equal(p.cancel(2),false);p.move(1,...forty);assert.equal(p.end(2),false);assert.equal(p.cancel(1),true);assert.deepEqual(p.value(),{paper:true,solved:false,tick:0});assert.equal(p.end(1),false);assert.equal(p.start(near,near,3,...up),true);
});
test('wrong time never progresses; manually aligning forty releases the owner once',()=>{
 const p=puzzle();p.pick(near,near);p.start(near,near,7,...up);p.move(7,...quarter);assert.equal(p.end(7),false);assert.equal(p.value().solved,false);assert.equal(p.start(near,near,8,...quarter),true);p.move(8,...forty);assert.equal(p.end(8),true);assert.equal(p.end(8),false);assert.equal(p.value().solved,true);assert.equal(p.start(near,near,9,...forty),false);
});
