import {describe, expect, it} from 'vitest';
import {createOfflineRehearsal, initialSnapshot} from './policy.ts';

const issue = 26;
const subject = {issue, area: 'gameUi'} as const;
const change = {path: 'src/breakout-clock.ts', operation: 'modify'} as const;
const proposal = (generation = 1, head = String(generation).repeat(40)) => ({
  kind: 'proposal', generation, base: 'a'.repeat(40), head, changes: [change], risk: 'none',
} as const);
const ci = (generation = 1) => ({
  ...proposal(generation), kind: 'ci',
  checks: {lint: 'pass', types: 'pass', unit: 'pass', build: 'pass', replayCompatibility: 'pass'},
} as const);

describe('F12 offline repair-attempt policy', () => {
  it('requires enrolled, immutable synthetic events, not JSON or another harness', () => {
    const harness = createOfflineRehearsal(subject);
    const s = initialSnapshot(issue, subject.area);
    const sample = harness.sample(proposal());
    expect(harness.decide(s, proposal())).toMatchObject({status: 'rejected', snapshot: s});
    expect(harness.decide(s, JSON.parse(JSON.stringify(sample))).status).toBe('rejected');
    expect(harness.decide(s, createOfflineRehearsal(subject).sample(proposal())).status).toBe('rejected');
    expect(Object.isFrozen(sample.changes[0])).toBe(true);
    expect(harness.decide(s, sample).status).toBe('reserved');
  });

  it('round-trips exact attempts across isolated restarts and hands off on the third failed generation', () => {
    let s = initialSnapshot(issue, subject.area);
    for (const generation of [1, 2, 3]) {
      const harness = createOfflineRehearsal(subject);
      const current = JSON.parse(JSON.stringify(s));
      const result = harness.decide(current, harness.sample(proposal(generation)));
      expect(result).toMatchObject({status: 'reserved', expectedRevision: s.revision});
      const failed = harness.decide(result.snapshot, harness.sample({...ci(generation), checks: {...ci().checks, unit: 'fail'}}));
      expect(failed.status).toBe(generation === 3 ? 'human-handoff' : 'ci-blocked');
      s = failed.snapshot;
    }
    expect(s.revision).toBe(6);
    expect(s.attempts.map(({generation, outcome}) => [generation, outcome])).toEqual([[1,'failed'],[2,'failed'],[3,'failed']]);
    expect(s.handoff).toBe('limit');
    const restarted = createOfflineRehearsal(subject);
    expect(restarted.decide(s, restarted.sample(proposal(4)))).toEqual({status: 'human-handoff', snapshot: s});
  });

  it('declares revision CAS and dedupes tied, reordered proposals', () => {
    const ruleSubject = {issue, area: 'gameRules'} as const;
    const harness = createOfflineRehearsal(ruleSubject);
    const original = initialSnapshot(issue, ruleSubject.area);
    const rule = {path: 'src/breakout-rules.ts', operation: 'modify'} as const;
    const path2 = {path: 'src/breakout.test.ts', operation: 'modify'} as const;
    const candidate = (generation = 1, head = String(generation).repeat(40)) =>
      ({...proposal(generation, head), changes: [rule]});
    const viewA = harness.decide(original, harness.sample({...candidate(), changes: [path2, rule]}));
    const viewB = harness.decide(original, harness.sample(candidate(1, 'b'.repeat(40))));
    let stored = original;
    const cas = ({status, expectedRevision, snapshot}: typeof viewA) => {
      if (status !== 'reserved' || expectedRevision !== stored.revision) return false;
      stored = snapshot;
      return true;
    };
    expect(cas(viewA)).toBe(true);
    expect(cas(viewB)).toBe(false);
    expect(harness.decide(stored, harness.sample({...candidate(), changes: [rule, path2]})).status).toBe('duplicate');
    expect(harness.decide(stored, harness.sample(candidate(1, 'b'.repeat(40)))).status).toBe('rejected');
    expect(harness.decide(stored, harness.sample(candidate(2))).status).toBe('busy');
    expect(stored.attempts).toHaveLength(1);
  });

  it.each(['auth', 'iam', 'cost', 'data-delete', 'security', 'unknown'] as const)(
    'hands off without consuming an attempt for %s risk', (risk) => {
      const harness = createOfflineRehearsal(subject);
      const s = initialSnapshot(issue, subject.area);
      const stopped = harness.decide(s, harness.sample({...proposal(), risk}));
      expect(stopped).toMatchObject({status: 'human-handoff', snapshot: {handoff: 'scope', attempts: []}});
      expect(harness.decide(stopped.snapshot, harness.sample(proposal())).status).toBe('human-handoff');
    });

  it.each([
    'src/Breakout.tsx', '.github/workflows/verify.yml', 'src/auth/pkce.ts', 'infra/stack.ts', 'src/../src/Breakout.tsx',
    'src/breakout.tsx', 'package-lock.json', 'server/handler.ts', 'src/breakout-rules.ts',
  ])('falls closed for %s or an area mismatch', (path) => {
    const harness = createOfflineRehearsal(subject);
    const s = initialSnapshot(issue, subject.area);
    const stopped = harness.decide(s, harness.sample({...proposal(), changes: [{...change, path}]}));
    expect(stopped).toMatchObject({status: 'human-handoff', snapshot: {handoff: 'scope', attempts: []}});
  });

  it.each(['rename', 'delete', 'add'] as const)('rejects %s even for a known file', (operation) => {
    const harness = createOfflineRehearsal(subject);
    const s = initialSnapshot(issue, subject.area);
    expect(harness.decide(s, harness.sample({...proposal(), changes: [{...change, operation}]})).status).toBe('human-handoff');
  });

  it('binds CI to the exact latest attempt, and admits a passing report without doing a promotion', () => {
    const harness = createOfflineRehearsal(subject);
    const initial = initialSnapshot(issue, subject.area);
    const s = harness.decide(initial, harness.sample(proposal())).snapshot;
    expect(harness.decide(s, harness.sample({...ci(), head: 'c'.repeat(40)})).status).toBe('rejected');
    expect(harness.decide(s, harness.sample({...ci(), base: 'd'.repeat(40)})).status).toBe('rejected');
    expect(harness.decide(s, harness.sample(ci(2))).status).toBe('rejected');
    const eligible = harness.decide(s, harness.sample(ci()));
    expect(eligible).toMatchObject({status: 'eligible-in-rehearsal', snapshot: {revision: 2}});
    expect(harness.decide(eligible.snapshot, harness.sample(ci())).status).toBe('duplicate');
    expect(harness.decide(eligible.snapshot, harness.sample(proposal(2))).status).toBe('rejected');
  });

  it('hands off if CI observes unauthorized scope or a different set of paths', () => {
    const harness = createOfflineRehearsal(subject);
    const s = harness.decide(initialSnapshot(issue, subject.area), harness.sample(proposal())).snapshot;
    const forbidden = harness.decide(s, harness.sample({...ci(), changes: [{...change, path: 'src/auth/pkce.ts'}]}));
    expect(forbidden).toMatchObject({status: 'human-handoff', snapshot: {handoff: 'ci-scope'}});
    expect(harness.decide(forbidden.snapshot, harness.sample(proposal(2))).status).toBe('human-handoff');
    const rules = {issue, area: 'gameRules'} as const;
    const ruleHarness = createOfflineRehearsal(rules);
    const rule = {...change, path: 'src/breakout-rules.ts'};
    const ruled = ruleHarness.decide(initialSnapshot(issue, rules.area),
      ruleHarness.sample({...proposal(), changes: [rule]})).snapshot;
    expect(ruleHarness.decide(ruled, ruleHarness.sample({
      ...ci(), changes: [rule, {...change, path: 'src/breakout.test.ts'}],
    }))).toMatchObject({status: 'human-handoff', snapshot: {handoff: 'ci-scope'}});
  });

  it('isolates issue and area, rejects corrupt durable state, and requires replay evidence for rules', () => {
    const rules = {issue, area: 'gameRules'} as const;
    const harness = createOfflineRehearsal(rules);
    const s = initialSnapshot(issue, rules.area);
    const changes = [{...change, path: 'src/breakout-rules.ts'}];
    const event = harness.sample({...proposal(), changes});
    expect(harness.decide(initialSnapshot(issue + 1, rules.area), event).status).toBe('rejected');
    expect(harness.decide(initialSnapshot(issue, subject.area), event).status).toBe('rejected');
    expect(harness.decide({...s, revision: 7}, event).status).toBe('rejected');
    expect(harness.decide(s, harness.sample({...proposal(2), changes})).status).toBe('rejected');
    const pending = harness.decide(s, event);
    expect(pending.status).toBe('reserved');
    const uncertain = harness.sample({...ci(), changes, checks: {...ci().checks, replayCompatibility: 'unknown'}});
    const stopped = harness.decide(pending.snapshot, uncertain);
    expect(stopped).toMatchObject({status: 'human-handoff', snapshot: {handoff: 'ci-unknown'}});
    const restarted = createOfflineRehearsal(rules);
    const restored = JSON.parse(JSON.stringify(stopped.snapshot));
    expect(restarted.decide(restored, restarted.sample({...proposal(2), changes}))).toEqual({
      status: 'human-handoff', snapshot: restored,
    });
    expect(restarted.decide(restored, restarted.sample({...ci(), changes})).status).toBe('rejected');
  });
});
