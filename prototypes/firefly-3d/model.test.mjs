import assert from 'node:assert/strict';
import {test} from 'vitest';
import {trial} from './model.mjs';
test('deterministic hand catch and lantern timing; foreign pointer does not cancel',()=>{
 let t=0;const read=()=>t,stepToStone=g=>{for(let i=0;i<6;i++)g.move(1,0);for(let i=0;i<3;i++)g.move(0,-1);};
 const g=trial(read);assert.equal(g.begin(1),false);assert.equal(g.tap(2),false);assert.equal(g.tap(0),true);assert.equal(g.tap(0),false);
 stepToStone(g);assert.equal(g.begin(1),true);t=3999;assert.equal(g.release(1),false);assert.deepEqual(g.frame().caught,[0]);
 assert.equal(g.begin(2),true);t=7999;assert.equal(g.cancel(1),false);assert.equal(g.release(1),false);assert.equal(g.release(2),true);assert.equal(g.release(2),false);assert.equal(g.frame().stripe,true);
 t=0;const h=trial(read);stepToStone(h);assert.equal(h.begin(3),true);h.move(0,1);t=4001;assert.equal(h.release(3),false);h.move(0,-1);assert.equal(h.begin(4),true);h.cancel();t=8001;assert.equal(h.release(4),false);assert.equal(h.begin(6),true);t=7000;assert.equal(h.release(6),false);h.stop();assert.equal(h.begin(7),false);
});
test('direct path can catch more normal insects without special stripe',()=>{
 const g=trial(()=>0);assert.equal(g.tap(0),true);
 for(let i=0;i<2;i++)g.move(1,0);for(let i=0;i<2;i++)g.move(0,-1);assert.equal(g.tap(1),true);
 for(let i=0;i<2;i++)g.move(1,0);g.move(0,-1);assert.equal(g.tap(2),true);assert.equal(g.frame().stripe,false);
});
