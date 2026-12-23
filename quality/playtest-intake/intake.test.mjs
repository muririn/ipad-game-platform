import { test } from 'vitest';
import assert from 'node:assert/strict';
import { collectPlaytestCandidates as collect, planPlaytestIntake } from './intake.mjs';
const appId='station3d';
const collectPlaytestCandidates = (...args) => collect(appId,...args);
const fail={consent:'approved-summary',device:'local-chromium-touch',revision:'1'.repeat(40),symptom:'touch-no-response',outcome:'failed'};
test('duplicate observations coalesce into one product draft',()=>{
  const [one]=collectPlaytestCandidates([fail,fail]);
  assert.equal(one.action,'draft-only');
  assert.equal(one.evidence.length,1);
  assert.equal(one.category,'product-feedback');
  assert.deepEqual(one.evidence[0].outcomes,['failed']);
});
test('existing symptom links, and before/after device and revision evidence remain distinct',()=>{
  const [one]=collectPlaytestCandidates([fail,{...fail,device:'physical-ipad-safari',revision:'2'.repeat(40),outcome:'passed'}],[{appId,symptom:fail.symptom,issueNumber:123}]);
  assert.equal(one.action,'link-existing');
  assert.equal(one.issueNumber,123);
  assert.deepEqual(one.evidence.map(r=>r.outcomes[0]),['failed','passed']);
});
test('contradictory same-version outcomes remain visible and do not assert a fix',()=>{
  const [one]=collectPlaytestCandidates([fail,{...fail,outcome:'passed'}]);
  assert.deepEqual(one.evidence[0].outcomes,['failed','passed']);
  assert.deepEqual(collectPlaytestCandidates([{...fail,outcome:'passed'}]),[]);
});
test('prose, lack of consent, unsupported case, and excessive payload fail closed',()=>{
  for (const bad of [{...fail,notes:'private example'}, {...fail,consent:'no'}, {...fail,symptom:'other'}, {...fail,revision:'LATEST'}])
    assert.throws(()=>collectPlaytestCandidates([fail,bad]),TypeError);
  assert.throws(()=>collectPlaytestCandidates(Array(101).fill(fail)),TypeError);
  assert.throws(()=>collectPlaytestCandidates([fail],[{appId,symptom:fail.symptom,issueNumber:1},{appId,symptom:fail.symptom,issueNumber:2}]),TypeError);
});
test('explicit cancelled and obsolete dispositions suppress only exact closed failures',()=>{
  const scope={appId,symptom:fail.symptom,device:fail.device,revision:fail.revision};
  for (const disposition of ['cancelled','obsolete']) {
    const closed={...scope,disposition};
    assert.deepEqual(collectPlaytestCandidates([fail,fail],[],[closed]),[]);
    for (const next of [
      {...fail,device:'physical-ipad-safari'}, {...fail,revision:'2'.repeat(40)}, {...fail,symptom:'launch-freezes'},
    ]) {
      const [draft]=collectPlaytestCandidates([fail,next],[],[closed]);
      assert.equal(draft.action,'draft-only');
      assert.equal(draft.symptom,next.symptom);
      assert.deepEqual(draft.evidence,[{device:next.device,revision:next.revision,outcomes:['failed']}]);
    }
    const [linked]=collectPlaytestCandidates([fail,{...fail,outcome:'passed'}],[{appId,symptom:scope.symptom,issueNumber:123}],[closed]);
    assert.equal(linked.action,'link-existing');
    assert.deepEqual(linked.evidence[0].outcomes,['failed','passed']);
  }
  const row={...scope,disposition:'cancelled'};
  for (const invalid of [[{...row,device:undefined}],[{...row,disposition:'fixed'}],[row,{...row,disposition:'obsolete'}],Array(101).fill(row)]) {
    assert.throws(()=>collectPlaytestCandidates([fail],[],invalid),TypeError);
  }
});

test('3D instructions are explicit and nonstation input cannot reuse issue state',()=>{
  const [result]=collectPlaytestCandidates([fail]);
  assert.equal(result.appId,appId);
  assert.match(result.steps.join(' '),/3D駅.*移動/);
  assert.doesNotMatch(JSON.stringify(result),/ブロック崩し|パドル/);
  for (const wrong of [undefined,'house-tour','__proto__','breakout']) {
    assert.throws(()=>collect(wrong,[fail]),TypeError);
  }
  assert.throws(()=>collectPlaytestCandidates([{...fail,appId}]),TypeError);
  assert.throws(()=>collectPlaytestCandidates([fail],[{appId:'breakout',symptom:fail.symptom,issueNumber:123}]),TypeError);
  assert.throws(()=>collectPlaytestCandidates([fail],[],[{
    appId:'breakout',symptom:fail.symptom,device:fail.device,revision:fail.revision,disposition:'cancelled',
  }]),TypeError);
});

test('rejects the all-zero revision in observations and both prior dispositions',()=>{
  const zero = '0'.repeat(40);
  const approved = collectPlaytestCandidates([fail]);
  assert.equal(approved[0].evidence[0].revision,fail.revision);
  assert.throws(()=>collectPlaytestCandidates([{...fail,revision:zero}]),TypeError);
  for (const disposition of ['cancelled','obsolete']) {
    const row = {appId,symptom:fail.symptom,device:fail.device,revision:fail.revision,disposition};
    assert.deepEqual(collectPlaytestCandidates([fail],[],[row]),[]);
    assert.throws(()=>collectPlaytestCandidates([fail],[],[{...row,revision:zero}]),TypeError);
  }
});


test('common intake coalesces approved known candidates and only emits fixed public fields',()=>{
  const [candidate]=collectPlaytestCandidates([fail]);
  const [again]=collectPlaytestCandidates([{...fail,revision:'2'.repeat(40)}]);
  const approve=candidate=>({candidate,publicationApproved:true});
  const result=planPlaytestIntake(appId,[approve(candidate),approve(again)]);
  assert.deepEqual(result,{candidates:[{kind:'playtest-feedback',appId,
    expected:'主人公が操作した方向に歩く',priority:'P1',dedupKey:'playtest-feedback:station3d:touch-no-response',
    publicEligible:true}],held:0});
  assert.deepEqual(planPlaytestIntake(appId,[approve(again),approve(candidate)]),result);
});

test('common intake holds unapproved, forged, extra, cross-app, and existing work without echoing input',()=>{
  const [candidate]=collectPlaytestCandidates([fail]);
  const [linked]=collectPlaytestCandidates([fail],[{appId,symptom:fail.symptom,issueNumber:821}]);
  const approve=candidate=>({candidate,publicationApproved:true});
  const forged={...candidate,appId:'other-app',expected:'do not echo raw input'};
  assert.deepEqual(planPlaytestIntake(appId,[
    {candidate,publicationApproved:false},approve(forged),{...approve(candidate),extra:'raw note'},
    approve({...candidate}),approve({symptom:'unknown'}),approve(linked),null,
  ]),{candidates:[],held:7});
  assert.deepEqual(planPlaytestIntake('other-app',[approve(candidate)]),{candidates:[],held:1});
  assert.equal(planPlaytestIntake(appId,[approve(candidate),approve(linked)]).candidates.length,0);
  const unapprovedLink={candidate:linked,publicationApproved:false};
  for (const entries of [[approve(candidate),unapprovedLink],[unapprovedLink,approve(candidate)]]) {
    assert.deepEqual(planPlaytestIntake(appId,entries),{candidates:[],held:1});
  }
  assert.equal(Reflect.set(candidate,'extra','raw note'),false);
});
