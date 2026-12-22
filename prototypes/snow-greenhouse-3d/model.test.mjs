import {test} from 'vitest';
import assert from 'node:assert/strict';
import {advance,initial,radius,coveredCount} from './model.mjs';
test('direct movement visits all three strips with growth and awards exactly once',()=>{
 const s=initial();assert.equal(radius(s),.24);
 const a=advance(s,0,.9);assert.equal(coveredCount(a),1);assert.equal(radius(a),.3);assert.equal(a.heat,0);
 const b=advance(a,0,1.35);assert.equal(coveredCount(advance(b,0,.9)),1);
 const c=advance(a,0,.1);assert.equal(coveredCount(c),2);
 const d=advance(c,0,-.7);assert.equal(coveredCount(d),3);assert.equal(radius(d),.42);assert.equal(d.heat,0);
 const final=advance(d,0,-1.53);assert.equal(final.heat,3);assert.equal(advance(final,0,1.6),final);
 assert.equal(advance(s,0,-1.53).heat,3);
});
test('empty ball at mouth and invalid coordinates cannot pay',()=>{
 const s=initial();assert.equal(advance(s,NaN,-1.53),s);
 const bypass=advance(advance(advance(s,1.05,1.65),1.05,-1.52),0,-1.52);
 assert.equal(coveredCount(bypass),0);assert.equal(bypass.heat,0);
});
