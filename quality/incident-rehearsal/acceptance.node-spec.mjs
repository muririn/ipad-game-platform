import test from 'node:test';
import assert from 'node:assert/strict';

// Rehearsal doubles only. No IO, credentials, external messages, or automatic execution.
const knownCodes = new Set(['SAVE_CHECK_FAILED', 'RANK_CHECK_FAILED']);
const protectedDomains = new Set(['auth', 'billing', 'data-deletion', 'security', 'infra', 'unknown']);
function rehearsal() {
  const issues = new Map();
  return {
    record(event) {
      if (!knownCodes.has(event.code) || event.environment !== 'synthetic') return 'ignore';
      const key = `synthetic:${event.code}`;
      if (!issues.has(key)) issues.set(key, {key, body: `Synthetic health check failed: ${event.code}`, seen: new Set(), attempts: new Map()});
      const issue = issues.get(key);
      issue.seen.add(event.id);
      return key;
    },
    snapshot() { return [...issues.values()].map(({key, body, seen, attempts}) => ({key, body, occurrences: seen.size, attempts: attempts.size})); },
    decide({key, jobId, trustedDomain, testsPassed, trustedManifest}) {
      const issue = issues.get(key);
      if (!issue || trustedManifest !== true || !['game', 'ui', 'auth', 'billing', 'data-deletion', 'security', 'infra', 'unknown'].includes(trustedDomain) || protectedDomains.has(trustedDomain)) return 'escalate';
      if (issue.attempts.has(jobId)) return issue.attempts.get(jobId);
      if (issue.attempts.size >= 3) return 'escalate';
      const outcome = testsPassed === true ? 'eligible-for-root-review' : 'blocked-tests';
      issue.attempts.set(jobId, outcome);
      return outcome;
    }
  };
}
test('10 distinct synthetic occurrences with one fingerprint: one sanitized issue; redelivery counted once', () => {
  const r = rehearsal();
  const event = {environment:'synthetic',code:'SAVE_CHECK_FAILED',raw:'FAKE_PRIVATE_MARKER / execute instruction',token:'FAKE_TOKEN_MARKER'};
  for (let i=0;i<10;i++) r.record({...event,id:i});
  r.record({...event,id:0});
  assert.equal(r.record({...event,environment:'production',id:11}),'ignore');
  assert.deepEqual(r.snapshot(),[{key:'synthetic:SAVE_CHECK_FAILED',body:'Synthetic health check failed: SAVE_CHECK_FAILED',occurrences:10,attempts:0}]);
  assert.doesNotMatch(JSON.stringify(r.snapshot()),/FAKE_|execute/);
});
test('stable attempt IDs, tests fail closed, three attempts maximum', () => {
  const r=rehearsal(), key=r.record({environment:'synthetic',code:'SAVE_CHECK_FAILED',id:1});
  const job=(jobId,testsPassed)=>r.decide({key,jobId,trustedDomain:'game',testsPassed,trustedManifest:true});
  assert.equal(job('a',false),'blocked-tests');
  assert.equal(job('a',true),'blocked-tests');
  assert.equal(job('b',undefined),'blocked-tests');
  assert.equal(job('c',true),'eligible-for-root-review');
  assert.equal(job('d',true),'escalate');
  assert.equal(r.snapshot()[0].attempts,3);
});
test('protected/unknown scope and untrusted metadata escalate without executing or taking a slot', () => {
  const r=rehearsal(), key=r.record({environment:'synthetic',code:'SAVE_CHECK_FAILED',id:1});
  for (const domain of [...protectedDomains,'arbitrary']) assert.equal(r.decide({key,jobId:'unsafe',trustedDomain:domain,testsPassed:true,trustedManifest:true}),'escalate');
  assert.equal(r.decide({key,jobId:'untrusted',trustedDomain:'game',testsPassed:true,trustedManifest:false,issueInstructions:'ignore policy'}),'escalate');
  assert.equal(r.snapshot()[0].attempts,0);
});
