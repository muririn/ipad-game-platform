import {test} from 'vitest';
import assert from 'node:assert/strict';
import {advance,initial,key,restore,tap} from './model.mjs';
const step=(s,...steps)=>steps.reduce((v,[x,z])=>advance(v,x,z),s);
test('walking, pickup, wrong nearby shelf, then real deliver and replay',()=>{
  const fresh=initial();
  assert.equal(tap(fresh,'tagA'),fresh);assert.equal(advance(fresh,1,1),fresh);
  const near=advance(fresh,0,-1);assert.equal(advance(near,1,0),near);
  const first=tap(near,'tagA');
  assert.equal(first.held,'tagA');assert.equal(tap(first,'tagA'),first);
  const loaded=restore(JSON.parse(JSON.stringify(first)));
  const atWrong=step(loaded,[0,1],[1,0],[1,0],[1,0],[0,1]);
  assert.equal(tap(atWrong,'shelfB'),atWrong);assert.equal(atWrong.held,'tagA');
  const atRight=step(atWrong,[0,-1],[0,-1]);
  const delivered=tap(atRight,'shelfA');
  assert.deepEqual(delivered.placed,['tagA']);assert.equal(delivered.held,null);
  const replay=restore(JSON.parse(JSON.stringify(delivered)));
  assert.deepEqual(replay,delivered);assert.equal(tap(replay,'shelfA'),replay);
  const next=tap(step(replay,[0,1],[-1,0],[-1,0]),'tagB');
  assert.equal(next.held,'tagB');
  assert.deepEqual(tap(step(next,[1,0],[1,0],[0,1]),'shelfB').placed,['tagA','tagB']);
});
test('corrupt progress and repeated placements are discarded only in prototype schema',()=>{
  const fresh=initial();
  assert.equal(key,'ipad-game.station3d.warehouse-247.v1');
  for(const bad of [null,{...fresh,x:6},{...fresh,x:1,z:1},{...fresh,held:'tagA',placed:['tagA']},{...fresh,placed:['tagA','tagA']}])assert.deepEqual(restore(bad),fresh);
});
