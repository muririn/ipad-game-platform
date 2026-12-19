import {test} from 'node:test';import assert from 'node:assert/strict';
import {preflightDispatchRecovery as pre} from './continuity-recovery-preflight.mjs';
const lease={repository:'muririn/ipad-game-platform',revision:7,epoch:5,assignment:'a',role:'review',workItem:'trial',phase:'acknowledged'};
const snapshot={...lease,asOf:100,version:11,complete:true,current:true,terminal:null,started:null,accepted:65,recoveryKey:null};
const feed=(patch={},snap={})=>({trigger:'scheduled_reconcile',lease,snapshot:{...snapshot,...snap},now:104,maxAge:5,grace:30,...patch});
test('accepted and explicitly not started yields one exact reservation candidate',()=>{
 assert.deepEqual(pre(feed()),{kind:'recovery_candidate',expectedRevision:7,expectedObservationVersion:11,key:'review/trial/a/5'});
});
test('GitHub retries and unsupported wakes remain hints',()=>{
 for(const trigger of ['github_wake','github_duplicate',null])assert.equal(pre(feed({trigger})).reason,'wake_hint_only');
});
test('an already started or unknown-start assignment never produces candidates',()=>{
 for(const started of [99,undefined])assert.equal(pre(feed({}, {started})).reason,'started_or_unknown');
});
test('missing, wrong generation, stale and future observations fail closed',()=>{
 for(const snap of [{complete:false},{epoch:4},{version:undefined},{asOf:98},{asOf:105}])assert.equal(pre(feed({},snap)).kind,'hold');
});
test('duplicate reservations and intermediate unacknowledged delivery remain held',()=>{
 assert.equal(pre(feed({}, {recoveryKey:'review/trial/a/5'})).reason,'duplicate_or_unknown_key');
 assert.equal(pre(feed({}, {recoveryKey:undefined})).reason,'duplicate_or_unknown_key');
 assert.equal(pre(feed({lease:{...lease,phase:'prepared'}})).reason,'acceptance_unconfirmed');
});
test('terminal state and acceptance grace cannot promote',()=>{
 for(const snap of [{terminal:'completed'},{terminal:undefined},{accepted:71}])assert.equal(pre(feed({},snap)).kind,'hold');
});