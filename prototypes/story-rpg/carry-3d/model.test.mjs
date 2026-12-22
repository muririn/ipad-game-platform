import assert from 'node:assert/strict';
import {test} from 'vitest';
import {clear,initial,restore,rotate,touchHandle,turnClear,walk} from './model.mjs';
const steps=(s,dx,dz,n)=>Array.from({length:n}).reduce(v=>walk(v,dx,dz),s);
test('walk to held end, hit door, retreat/rotate, cross and finish exactly once',()=>{
 const fresh=initial();assert.equal(touchHandle(fresh),fresh);
 const carrying=touchHandle(steps(fresh,.5,0,3));assert.equal(carrying.phase,'carry');
 const blocked=steps(carrying,.5,0,3);assert.equal(blocked.x,3.5);
 assert.equal(walk(blocked,.5,0),blocked);assert.equal(rotate(blocked,60),blocked);
 assert.equal(touchHandle(blocked),blocked);
 const safe=steps(blocked,-.5,0,3),aligned=rotate(safe,60);
 assert.equal(aligned.axis,'x');assert.equal(rotate(safe,7),safe);
 const across=steps(aligned,.5,0,8);assert.equal(across.x,6);
 const done=touchHandle(across);assert.equal(done.phase,'set');
 assert.deepEqual(restore(JSON.parse(JSON.stringify(done))),done);assert.equal(touchHandle(done),done);
});
test('swept pose rejects offset and rotation by jamb; corrupt saves default',()=>{
 assert.equal(clear(3.5,3.5,4,3.5,'x'),false);assert.equal(clear(3.5,3,4,3,'z'),false);
 assert.equal(turnClear(3.5,3),false);assert.equal(turnClear(2,3),true);
 for(const invalid of [{...initial(),phase:'set'},{...initial(),phase:'carry',x:4,z:3},{...initial(),axis:'unknown'},{...initial(),px:2,pz:3}])assert.deepEqual(restore(invalid),initial());
});
