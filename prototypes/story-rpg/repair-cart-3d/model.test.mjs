import {test} from 'vitest';
import assert from 'node:assert/strict';
import {cartFixture} from './model.mjs';
const go=g=>{for(let i=0;i<240&&g.state().phase==='rolling'&&g.state().z<2.40;i++){if(g.state().player.z<g.state().z-.1)g.move(0,1);g.step();}};
const stop=g=>{for(let i=0;i<44;i++){if(g.state().player.z<g.state().z-.1)g.move(0,1);g.step();}};
test('nearby latch and continuous brake, one owner and one reward',()=>{
 let g=cartFixture();for(let i=0;i<5;i++)g.move(0,1);assert.equal(g.releaseLatch(),false);for(let i=0;i<5;i++)g.move(0,-1);assert.equal(g.releaseLatch(),true);go(g);
 assert.equal(g.brake(1),true);assert.equal(g.brake(2),false);assert.equal(g.cancel(2),false);stop(g);assert.equal(g.state().phase,'parked');assert.equal(g.state().reward,1);assert.equal(g.brake(3),false);g.step();assert.equal(g.state().reward,1);
});
test('early braking, cancel, overshoot and nearby reset before success',()=>{
 const g=cartFixture();g.releaseLatch();assert.equal(g.brake(1),true);for(let i=0;i<12;i++)g.step();assert.equal(g.state().phase,'rolling');assert.equal(g.state().reward,0);assert.equal(g.cancel(1),true);assert.equal(g.state().owner,null);
 for(let i=0;i<360;i++)g.step();assert.equal(g.state().phase,'bumper');assert.equal(g.state().reward,0);assert.equal(g.pushBack(),false);
 for(let i=0;i<160&&g.state().phase!=='latched';i++){const s=g.state();if(Math.abs(s.z-s.player.z)>.46)g.move(0,Math.sign(s.z-s.player.z));else g.pushBack();}assert.equal(g.state().phase,'latched');while(g.state().player.z>.72)g.move(0,-1);assert.equal(g.releaseLatch(),true);go(g);assert.equal(g.brake(5),true);stop(g);assert.equal(g.state().phase,'parked');
});
