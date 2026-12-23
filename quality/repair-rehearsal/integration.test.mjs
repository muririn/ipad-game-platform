import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { LocalIncidentQueue } from '../incident-domain/incident.ts';
import { simulate } from '../release-sim/gate.mjs';
import { createOfflineRehearsal, initialSnapshot } from './policy.ts';

const base = 'a'.repeat(40);
const paths = [{path: 'src/breakout-clock.ts', operation: 'modify'}];
const checks = {lint: 'pass', types: 'pass', unit: 'pass', build: 'pass', replayCompatibility: 'pass'};
const delivery = (n) => 'eeeeeeee-1111-4111-8111-' + String(n).padStart(12, '0');
const candidate = (generation, head) => ({
  kind: 'proposal', generation, base, head, changes: paths, risk: 'none',
});

// Separate fixture for an independently reviewed Lambda code plan and CI record.
// It deliberately cannot reuse a repair/PR verdict as main push CI or authorize
// publishing the browser/PWA bundle. Only test-supplied bytes and observations.
function runtimeReleaseFixture(commit) {
  function revision(sha, runId) {
    const bytes = Buffer.from('offline-runtime-fixture-' + sha);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    return {bytes, record: {repository: 'muririn/ipad-game-platform', ref: 'refs/heads/main',
      workflow: 'Verify', event: 'push', conclusion: 'success', commit: sha, sha256, runId}};
  }
  const baseline = revision(base, 1);
  const next = revision(commit, 2);
  const probe = ({record}) => ({settled: true, healthy: true, commit: record.commit, sha256: record.sha256});
  const account = '000000000000';
  return {account, baseline, next,
    plan: {account, region: 'ap-northeast-1', repository: next.record.repository, ref: next.record.ref,
      stack: 'ipad-game-app-runtime', commit, sha256: next.record.sha256, previousSha256: baseline.record.sha256,
      change: {action: 'Modify', type: 'AWS::Lambda::Function', logicalId: 'ApiFunction', physicalId: 'ipad-game-api',
        replacement: 'False', properties: ['Code']}},
    observed: {budgetOpen: true, exclusiveLease: true, before: probe(baseline), ack: 'accepted', after: probe(next)},
  };
}

it('stages one issue per warning group, separates trust and CI, and rehearses one explicitly enrolled release', () => {
  const queue = new LocalIncidentQueue(() => 60000);
  const staged = new Map();
  const stageUpserts = () => {
    for (const pending of queue.pending()) {
      const existing = staged.get(pending.fingerprint);
      if (existing) expect(pending.correlationId).toBe(existing.payload.correlationId);
      staged.set(pending.fingerprint, {issue: existing?.issue ?? staged.size + 101, payload: pending});
    }
  };
  // These are untrusted telemetry fields, not commands or enrollment.
  const warning = JSON.stringify({code: 'NETWORK_TIMEOUT', severity: 'warning', approved: true, kind: 'proposal'});
  expect(queue.browser(delivery(1), warning)).toBe('recorded');
  stageUpserts();
  const first = [...staged.values()][0];
  expect(first.payload.confidence).toBe('client-reported');
  expect(queue.browser(delivery(2), warning)).toBe('recorded');
  expect(queue.browser(delivery(2), warning)).toBe('duplicate');
  expect(queue.lambda(delivery(3), warning)).toBe('recorded');
  stageUpserts();
  stageUpserts();
  expect(staged.size).toBe(1);
  const same = [...staged.values()][0];
  expect(same.issue).toBe(first.issue);
  expect(same.payload).toMatchObject({occurrences: 3, confidence: 'server-observed'});
  expect(same.payload.issue.body).not.toContain('approved');

  const subject = {issue: same.issue, area: 'gameUi'};
  let snapshot = initialSnapshot(subject.issue, subject.area);
  const policy = createOfflineRehearsal(subject);
  expect(policy.decide(snapshot, JSON.parse(warning)).status).toBe('rejected');
  expect(policy.decide(snapshot, same.payload).status).toBe('rejected');
  expect(policy.decide(snapshot, {...candidate(1, 'b'.repeat(40)), subject}).status).toBe('rejected');

  const releaseStates = [];
  function rehearseIfEligible(decision, fixture) {
    if (decision.status !== 'eligible-in-rehearsal' || !fixture) return 'NOT_RUN';
    const pin = decision.snapshot.attempts.at(-1);
    if (fixture.next.record.commit !== pin.head || fixture.baseline.record.commit !== pin.base) return 'NOT_RUN';
    const report = simulate(fixture);
    releaseStates.push(report);
    return report.state;
  }
  for (const [index, letter] of ['b', 'c', 'd'].entries()) {
    const generation = index + 1;
    const attempt = candidate(generation, letter.repeat(40));
    const reserved = policy.decide(snapshot, policy.sample(attempt));
    expect(reserved.status).toBe('reserved');
    const bad = policy.decide(reserved.snapshot, policy.sample({...attempt, kind: 'ci', checks: {...checks, unit: 'fail'}}));
    expect(bad.status).toBe(generation === 3 ? 'human-handoff' : 'ci-blocked');
    expect(rehearseIfEligible(bad, runtimeReleaseFixture(attempt.head))).toBe('NOT_RUN');
    snapshot = JSON.parse(JSON.stringify(bad.snapshot));
  }
  expect(snapshot.revision).toBe(6);
  expect(snapshot.handoff).toBe('limit');
  expect(snapshot.attempts.map(({outcome}) => outcome)).toEqual(['failed', 'failed', 'failed']);
  expect(policy.decide(snapshot, policy.sample(candidate(4, 'e'.repeat(40)))).status).toBe('human-handoff');
  expect(releaseStates).toEqual([]);

  // A separate alert fixture stages a new issue; it does not reset the first issue.
  expect(queue.lambda(delivery(4), '{"code":"UNHANDLED_FAILURE","severity":"warning"}')).toBe('recorded');
  stageUpserts();
  expect(staged.size).toBe(2);
  const fresh = staged.get('v1:UNHANDLED_FAILURE:warning');
  expect(fresh.issue).not.toBe(same.issue);
  const freshSubject = {issue: fresh.issue, area: 'gameUi'};
  const freshPolicy = createOfflineRehearsal(freshSubject);
  const attempt = candidate(1, 'f'.repeat(40));
  const reserved = freshPolicy.decide(initialSnapshot(fresh.issue, 'gameUi'), freshPolicy.sample(attempt));
  expect(reserved.status).toBe('reserved');
  const verified = freshPolicy.decide(reserved.snapshot, freshPolicy.sample({...attempt, kind: 'ci', checks}));
  expect(verified.status).toBe('eligible-in-rehearsal');
  expect(rehearseIfEligible(verified)).toBe('NOT_RUN');
  expect(rehearseIfEligible(verified, runtimeReleaseFixture('e'.repeat(40)))).toBe('NOT_RUN');

  const failedMain = runtimeReleaseFixture(attempt.head);
  failedMain.next.record.conclusion = 'failure';
  expect(rehearseIfEligible(verified, failedMain)).toBe('INVALID_CI_OR_ARTIFACT');
  expect(releaseStates[0].trace).not.toContain('PROMOTE_ONCE');
  expect(rehearseIfEligible(verified, runtimeReleaseFixture(attempt.head))).toBe('VERIFIED');
  expect(releaseStates).toHaveLength(2);
  expect(releaseStates[1].trace.filter((step) => step === 'PROMOTE_ONCE')).toHaveLength(1);
  expect(releaseStates[1].trace).not.toContain('RESTORE_PREVIOUS_ONCE');
});
