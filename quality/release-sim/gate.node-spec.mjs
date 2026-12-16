import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
import {simulate, snapshotEvidence} from './gate.mjs';

function revision(letter, runId) {
  const bytes=Buffer.from('fixture-'+letter);
  const sha256=createHash('sha256').update(bytes).digest('hex');
  return {bytes,record:{repository:'muririn/ipad-game-platform',ref:'refs/heads/main',
    workflow:'Verify',event:'push',conclusion:'success',commit:letter.repeat(40),sha256,runId}};
}
function fixture() {
  const baseline=revision('a', 5), next=revision('b', 6);
  const probe=({record:r})=>({commit:r.commit,sha256:r.sha256,healthy:true,settled:true});
  const account='000000000000';
  return {account, baseline,next,plan:{
    repository:next.record.repository,ref:next.record.ref,account,region:'ap-northeast-1',
    stack:'ipad-game-app-runtime',commit:next.record.commit,sha256:next.record.sha256,
    previousSha256:baseline.record.sha256,
    change:{action:'Modify',type:'AWS::Lambda::Function',logicalId:'ApiFunction',
      physicalId:'ipad-game-api',replacement:'False',properties:['Code']}},
    observed:{budgetOpen:true,exclusiveLease:true,before:probe(baseline),ack:'accepted',
      after:probe(next),leaseStillHeld:true,rollbackHead:next.record.sha256,
      rollbackBudgetOpen:true,restored:probe(baseline)}};
}
function expect(input,state,restores=0) {
  const result=simulate(input);
  assert.equal(result.state,state);
  assert.equal(result.trace.filter(x=>x==='RESTORE_PREVIOUS_ONCE').length,restores);
  assert.ok(result.trace.filter(x=>x==='PROMOTE_ONCE').length<=1);
  assert.ok(Object.isFrozen(result.trace));
  return result;
}
test('happy path uses exact healthy revision and immutable CI pin',()=>{
  const f=fixture();expect(f,'VERIFIED');
  const pin=snapshotEvidence(f.next.record,f.next.bytes);
  f.next.record.commit='c'.repeat(40);
  assert.equal(pin.commit,'b'.repeat(40));assert.ok(Object.isFrozen(pin));
  expect(f,'TARGET_OR_EVIDENCE_MISMATCH');
});
test('wrong ref, account, target, stack, digest, or revision fails closed',()=>{
  for(const [k,v] of Object.entries({repository:'another/repo',ref:'refs/heads/dev',account:'111111111111',
    region:'us-west-1',stack:'ipad-game-dev-bootstrap',commit:'e'.repeat(40),previousSha256:'a'.repeat(64),sha256:'b'.repeat(64)})){
    const f=fixture();f.plan[k]=v;expect(f,'TARGET_OR_EVIDENCE_MISMATCH');
  }
});
test('no failed CI, replayed PR checks, duplicate release, or tampered artifact',()=>{
  for(const [k,v] of Object.entries({conclusion:'failure',ref:'refs/heads/pr',event:'pull_request',
    runId:0,commit:'HEAD',workflow:'unknown'})){
    const f=fixture(); f.next.record[k]=v;expect(f,'INVALID_CI_OR_ARTIFACT');
  }
  for(const k of ['baseline','next']){
    const f=fixture();f[k].bytes[0]^=1;expect(f,'INVALID_CI_OR_ARTIFACT');
  }
  const same=fixture();same.next=same.baseline;same.plan.commit=same.next.record.commit;
  same.plan.sha256=same.next.record.sha256;expect(same,'TARGET_OR_EVIDENCE_MISMATCH');
});
test('forbidden plan incl delete, replacement, IAM, other resources, unknown change fields',()=>{
  for(const [k,v] of [['action','Remove'],['action','Add'],['replacement','Conditional'],
    ['replacement','True'],['logicalId','Another'],['physicalId','ipad-game-other'],
    ['type','AWS::IAM::Role'],['type','AWS::DynamoDB::Table'],['type','AWS::CloudFront::Distribution'],
    ['properties',['Code','Role']],['properties',[]],['extra',true]]){
    const f=fixture();f.plan.change[k]=v;expect(f,'CHANGE_DENIED');
  }
});
test('failed or mismatched known-good baseline causes no mutation',()=>{
  const f=fixture();f.observed.before.healthy=false;
  assert.ok(!expect(f,'BASELINE_UNHEALTHY').trace.includes('PROMOTE_ONCE'));
  f.observed.before=f.observed.after; expect(f,'BASELINE_UNHEALTHY');
});
test('budget freeze or missing exclusive lease blocks promotion',()=>{
  for (const key of ['budgetOpen','exclusiveLease']) {const f=fixture(); f.observed[key]=false; expect(f,'RELEASE_LOCKED');}
});
test('timeout reconciles never retries and never blindly rolls back',()=>{
  const f=fixture();f.observed.ack='timeout';expect(f,'VERIFIED');
  f.observed.after.settled=false;expect(f,'HOLD_INDETERMINATE');
  f.observed.after={...f.observed.before,commit:'c'.repeat(40)};expect(f,'HOLD_INDETERMINATE');
  f.observed.after=f.observed.before;expect(f,'UNCHANGED');
});
test('candidate fails after publication: rollback to exact healthy baseline',()=>{
  for(const ack of ['accepted','timeout']){
    const f=fixture();f.observed.ack=ack;f.observed.after.healthy=false;expect(f,'ROLLED_BACK',1);
  }
});
test('unsafe rollback or lost lease prevents overwriting another release',()=>{
  for(const key of ['rollbackHead','leaseStillHeld','rollbackBudgetOpen']){
    const f=fixture();f.observed.after.healthy=false;f.observed[key]=false;expect(f,'HOLD_ROLLBACK');
  }
});
test('unhealthy, stale or unsettled rollback never falsely succeeds',()=>{
  for(const [k,v] of [['healthy',false],['settled',false],['commit','c'.repeat(40)],['sha256','0'.repeat(64)]]){
    const f=fixture();f.observed.after.healthy=false;f.observed.restored[k]=v;expect(f,'HOLD_ROLLBACK',1);
  }
});
test('unsettled baseline and invalid CI scalar types never promote',()=>{
  const f=fixture(); f.observed.before.settled=false;expect(f,'BASELINE_UNHEALTHY');
  f.next.record.commit=[f.next.record.commit]; expect(f,'INVALID_CI_OR_ARTIFACT');
});
