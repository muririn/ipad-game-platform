import {test} from 'vitest';
import assert from 'node:assert/strict';
import {foyer,routes} from './model.mjs';
test('distinct literal loopback fixture origins, exact paths and no credentials',()=>{
 const host='http://127.0.0.1:9000',r={clock:'http://127.0.0.1:9001/clock/',warehouse:'http://127.0.0.1:9002/warehouse/',tilt:'http://127.0.0.1:9003/tilt/',ferry:'http://127.0.0.1:9004/ferry/'};
 assert.deepEqual(routes(r,host),r);
 for(const bad of ['http://127.0.0.1:9000/clock/','https://127.0.0.1:9001/clock/','http://127.0.0.1:9002/clock/','http://127.0.0.1:9001/clock/?x=1','http://user@127.0.0.1:9001/clock/','http://127.0.0.1:9001/../warehouse/','http://localhost:9001/clock/'])assert.throws(()=>routes({...r,clock:bad},host));
});
test('only nearby entrance, no host movement while visiting, stale returns refused',()=>{
 const g=foyer();assert.equal(g.enter('clock'),null);assert.equal(g.enter('__proto__'),null);
 for(let i=0;i<3;i++)g.move(-1,0);for(let i=0;i<3;i++)g.move(0,-1);
 const a=g.enter('clock');assert.equal(a.key,'clock');assert.equal(g.move(1,0),false);assert.equal(g.enter('warehouse'),null);assert.equal(g.back({...a,seq:0}),false);assert.equal(g.back(a),true);assert.deepEqual(g.state().p,{x:-1.35,z:1.61});
 for(let i=0;i<6;i++)g.move(1,0);const b=g.enter('warehouse');assert.equal(b.key,'warehouse');assert.equal(g.back(a),false);assert.equal(g.back(b),true);assert.equal(g.state().visit,null);
});
test('the third door is isolated and returns to the exact world coordinate',()=>{
 const h='http://127.0.0.1:9000',r={clock:'http://127.0.0.1:9001/clock/',warehouse:'http://127.0.0.1:9002/warehouse/',tilt:'http://127.0.0.1:9003/tilt/',ferry:'http://127.0.0.1:9004/ferry/'};
 assert.throws(()=>routes({...r,tilt:'http://127.0.0.1:9002/tilt/'},h));
 assert.throws(()=>routes({...r,tilt:'http://127.0.0.1:9003/warehouse/'},h));
 const g=foyer();assert.equal(g.enter('tilt'),null);
 for(let i=0;i<3;i++)g.move(0,-1);
 const before=g.state().p;assert.equal(g.enter('warehouse'),null);const a=g.enter('tilt');assert.equal(a.key,'tilt');
 assert.equal(g.move(1,0),false);assert.equal(g.back(a),true);assert.deepEqual(g.state().p,before);
 const b=g.enter('tilt');assert.notEqual(b.seq,a.seq);assert.equal(g.back(a),false);assert.equal(g.back(b),true);
});

test('ferry requires the earned dispatch and exact nearby exit, and restores the entry coordinate',()=>{
 const g=foyer();assert.equal(g.enter('ferry',true),null);for(let i=0;i<3;i++)g.move(1,0);
 const p=g.state().p;assert.equal(g.enter('ferry'),null);assert.equal(g.enter('ferry',1),null);
 const v=g.enter('ferry',true);assert.equal(v.key,'ferry');assert.equal(g.back(v),true);assert.deepEqual(g.state().p,p);
});
