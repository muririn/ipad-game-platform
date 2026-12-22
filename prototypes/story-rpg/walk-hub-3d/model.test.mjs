import {test} from 'vitest';
import assert from 'node:assert/strict';
import {foyer,routes} from './model.mjs';
test('distinct literal loopback fixture origins, exact paths and no credentials',()=>{
 const host='http://127.0.0.1:9000',r={clock:'http://127.0.0.1:9001/clock/',warehouse:'http://127.0.0.1:9002/warehouse/'};
 assert.deepEqual(routes(r,host),r);
 for(const bad of ['http://127.0.0.1:9000/clock/','https://127.0.0.1:9001/clock/','http://127.0.0.1:9002/clock/','http://127.0.0.1:9001/clock/?x=1','http://user@127.0.0.1:9001/clock/','http://127.0.0.1:9001/../warehouse/','http://localhost:9001/clock/'])assert.throws(()=>routes({...r,clock:bad},host));
});
test('only nearby entrance, no host movement while visiting, stale returns refused',()=>{
 const g=foyer();assert.equal(g.enter('clock'),null);assert.equal(g.enter('__proto__'),null);
 for(let i=0;i<3;i++)g.move(-1,0);for(let i=0;i<3;i++)g.move(0,-1);
 const a=g.enter('clock');assert.equal(a.key,'clock');assert.equal(g.move(1,0),false);assert.equal(g.enter('warehouse'),null);assert.equal(g.back({...a,seq:0}),false);assert.equal(g.back(a),true);assert.deepEqual(g.state().p,{x:-1.35,z:1.61});
 for(let i=0;i<6;i++)g.move(1,0);const b=g.enter('warehouse');assert.equal(b.key,'warehouse');assert.equal(g.back(a),false);assert.equal(g.back(b),true);assert.equal(g.state().visit,null);
});
