import {test} from 'vitest';
import assert from 'node:assert/strict';
import {initial,step,near,visible,begin,preview,release,align,restore} from './model.mjs';
const arrive=()=>{let s=step(initial(),1,0);s=step(s,0,1);s=step(s,1,0);s=step(s,1,0);return step(s,0,-1);};
test('column blocks and remote rotation does not activate',()=>{const a=initial();assert.equal(visible(a),false);assert.equal(begin(a,1,10),null);assert.equal(align(a,2),a);const b=step(a,1,0);assert.equal(step(b,1,0),b);assert.equal(near(arrive()),true);});
test('physical detents, skipped pointer ownership and one persistent response',()=>{const s=arrive(),h=begin(s,7,10);assert.equal(preview(s,h,7,35),0);assert.equal(preview(s,h,7,36),1);assert.equal(preview(s,h,7,62),2);assert.equal(release(s,h,8,62),s);assert.equal(release(s,null,7,62),s);const d=release(s,h,7,62);assert.equal(d.heard,true);assert.equal(d.detent,2);const e=align(d,1);assert.equal(e.heard,true);assert.equal(align(e,2).heard,true);assert.deepEqual(restore(JSON.parse(JSON.stringify(d))),d);assert.deepEqual(restore({...s,x:2,z:2}),initial());assert.deepEqual(restore({...s,detent:3}),initial());});
