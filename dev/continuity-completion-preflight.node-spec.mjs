import test from 'node:test';
import assert from 'node:assert/strict';
import {preflightDispatchCompletion as preflight} from './continuity-completion-preflight.mjs';

const lease=Object.freeze({repository:'muririn/ipad-game-platform',role:'build',assignment:'run-a',
  workItem:'issue-544',epoch:2,revision:13,phase:'acknowledged'});
const snapshot=Object.freeze({...lease,version:8,current:true,complete:true,asOf:100,
  accepted:70,started:75,completedAt:94,terminal:'completed',completionKey:null});
const input=Object.freeze({trigger:'scheduled_reconcile',lease,snapshot,now:105,maxAge:5});
const withSnapshot=patch=>({...input,snapshot:{...snapshot,...patch}});

test('repeated assessment returns the same candidate and never changes frozen state',()=>{
  const expected={kind:'completion_candidate',expectedRevision:13,expectedObservationVersion:8,
    key:'complete/build/issue-544/run-a/2/13'};
  assert.deepEqual(preflight(input),expected);
  assert.deepEqual(preflight(input),expected);
  assert.equal(snapshot.completionKey,null);
});

test('notifications are wake hints only, and their completion body never overrides the readback',()=>{
  assert.deepEqual(preflight({...input,trigger:'completion_notification',notification:snapshot}),
    {kind:'hold',reason:'wake_hint_only'});
  assert.equal(preflight({...withSnapshot({terminal:null}),notification:snapshot}).kind,'hold');
});

test('wrong assignment, old execution, wrong scope and failed or incomplete reads hold',()=>{
  for (const patch of [{assignment:'run-b'},{role:'other'},{workItem:'issue-545'},{epoch:1},
    {revision:12},{repository:'other/repo'},{complete:false},{current:undefined},{version:undefined}]) {
    assert.equal(preflight(withSnapshot(patch)).kind,'hold');
  }
  assert.equal(preflight({...input,snapshot:null}).kind,'hold');
});

test('stale or future readback, unconfirmed completion, or impossible timestamps hold',()=>{
  for (const patch of [{asOf:99},{asOf:106},{completedAt:101},{started:95},
    {accepted:undefined},{accepted:null},{accepted:106},{accepted:76},{accepted:70.5},
    {started:null},{completedAt:null},{terminal:'failed'},{terminal:null}]) {
    assert.equal(preflight(withSnapshot(patch)).kind,'hold');
  }
});

test('consumed and unknown consumption states hold, including unexpected fallback values',()=>{
  for (const completionKey of ['complete/build/issue-544/run-a/2/13',undefined,false,'']) {
    assert.deepEqual(preflight(withSnapshot({completionKey})),{kind:'hold',reason:'duplicate_or_unknown_key'});
  }
});
