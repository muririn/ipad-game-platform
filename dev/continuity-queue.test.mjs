import { spawnSync } from 'node:child_process';
import { fileURLToPath, URL } from 'node:url';
import process from 'node:process';
import { expect, it } from 'vitest';
import { planQueue } from './continuity-queue.mjs';

const lane = (id, state = 'local', opts = {}) => ({id, state, dependsOn: [], attempts: 0, ...opts});
const scope = {action: 'review-pr', revision: 'a'.repeat(40)};
it('reads the synthetic fixture through the user CLI and leaves independent work ready', () => {
  const cmd = name => fileURLToPath(new URL(name, import.meta.url));
  const run = spawnSync(process.execPath, [cmd('./continuity-queue.mjs'), cmd('./continuity-queue.example.json')], {encoding: 'utf8'});
  expect(run.status).toBe(0);
  expect(JSON.parse(run.stdout)).toEqual([
    {id: 'client-ci', next: 'wait_ci'}, {id: 'release-approval', next: 'wait_approval'},
    {id: 'release-check', next: 'wait_dependencies'}, {id: 'local-inflight', next: 'wait_running'}, {id: 'local-acceptance', next: 'ready_local'},
  ]);
});
it('refuses invalid dependencies, cycles and duplicate ids', () => {
  expect(() => planQueue({lanes: [lane('a', 'local', {dependsOn: ['unknown']})]})).toThrow('unknown dependency');
  expect(() => planQueue({lanes: [lane('a', 'local', {dependsOn: ['b']}), lane('b', 'local', {dependsOn: ['a']})]})).toThrow('dependency cycle');
  expect(() => planQueue({lanes: [lane('a'), lane('a')]})).toThrow('invalid lane');
});
it('requires exact gate evidence, reviews handoff without executing, and stops retrying at three', () => {
  const input = {lanes: [
    lane('a', 'approval', {expected: scope, evidence: {...scope, revision: 'b'.repeat(40), outcome: 'approved'}}),
    lane('b', 'approval', {expected: scope, evidence: {...scope, action: 'other-action', outcome: 'approved'}}),
    lane('c', 'approval', {expected: scope, evidence: {...scope, outcome: 'approved'}}),
    lane('d', 'ci', {expected: scope, evidence: {...scope, outcome: 'failed'}}),
    lane('e', 'failed', {attempts: 2}), lane('f', 'failed', {attempts: 3}),
    lane('g', 'done'), lane('h', 'local', {dependsOn: ['g']}),
  ]};
  expect(planQueue(input).map(row => row.next)).toEqual([
    'hold_scope_mismatch','hold_scope_mismatch','review_handoff','wait_ci','ready_local_retry','hold_retry_limit','done','ready_local',
  ]);
});

it('reports due, distinct causes through the same CLI without dispatch or notification', () => {
  const path = name => fileURLToPath(new URL(name, import.meta.url));
  const run = spawnSync(process.execPath, [path('./continuity-queue.mjs'), path('./continuity-diagnostics.example.json')], {encoding: 'utf8'});
  expect(run.status).toBe(0);
  const rows = JSON.parse(run.stdout);
  expect(rows.map(row => [row.next, row.diagnostic.category, row.diagnostic.due])).toEqual([
    ['wait_ci', 'ci_failed', true], ['wait_running', 'progress_check_due', true],
    ['wait_approval', 'approval_wait', false], ['ready_local', 'ready', true],
  ]);
  expect(rows[0].diagnostic).toEqual({category: 'ci_failed', waitSince: '2030-01-02T12:00:00Z',
    lastProgress: {kind: 'artifact', at: '2030-01-02T12:00:00Z'}, recheckAt: '2030-01-02T12:30:00Z',
    due: true, nextCheck: 'inspect_exact_revision_ci'});
});
it('rejects future progress, missing wait onset and invalid calendar timestamps', () => {
  const asOf = '2030-01-02T12:30:00Z';
  const observation = {waitSince: '2030-01-02T12:00:00Z', recheckAt: asOf, lastProgress: null};
  const check = (change, now = asOf) => planQueue({asOf: now, lanes: [lane('run', 'running', {observation: {...observation, ...change}})]});
  expect(() => check({lastProgress: {kind: 'local-check', at: '2030-01-02T12:31:00Z'}})).toThrow('invalid progress observation');
  expect(() => check({waitSince: undefined})).toThrow('invalid wait window');
  expect(() => check({recheckAt: '2030-02-30T12:30:00Z'})).toThrow('invalid observation timestamp');
  expect(check({}, '2030-01-02T12:29:59.999Z')[0].diagnostic).toMatchObject({category: 'work_running', due: false});
});

it('does not treat stale completed work as due or confuse approval with stalled work', () => {
  const asOf = '2030-01-02T12:00:00Z';
  const observation = {waitSince: asOf, recheckAt: asOf, lastProgress: null};
  const rows = planQueue({asOf, lanes: [
    lane('done', 'done', {observation}),
    lane('approval', 'approval', {expected: scope, observation}),
    lane('pass', 'ci', {expected: scope, evidence: {...scope, outcome: 'passed'}, observation}),
    lane('pending', 'ci', {expected: scope, observation}),
  ]});
  expect(rows.map(row => [row.diagnostic.category, row.diagnostic.due, row.diagnostic.lastProgress])).toEqual([
    ['complete', false, null], ['approval_wait', true, null],
    ['handoff_review', true, null], ['ci_wait', true, null],
  ]);
});

it('triages verified failures and denials immediately without expediting ordinary waits', () => {
  const asOf = '2030-01-02T12:00:00Z';
  const observation = {waitSince: asOf, recheckAt: '2030-01-02T13:00:00Z', lastProgress: null};
  const rows = planQueue({asOf, lanes: [
    lane('ci-failed', 'ci', {expected: scope, evidence: {...scope, outcome: 'failed'}, observation}),
    lane('denied', 'approval', {expected: scope, evidence: {...scope, outcome: 'denied'}, observation}),
    lane('mismatch', 'ci', {expected: scope, evidence: {...scope, revision: 'b'.repeat(40), outcome: 'passed'}, observation}),
    lane('limit', 'failed', {attempts: 3, observation}),
    lane('local-error', 'failed', {attempts: 1, observation}),
    lane('ci-pending', 'ci', {expected: scope, observation}),
    lane('approval-wait', 'approval', {expected: scope, observation}),
    lane('ready', 'local', {observation}),
    lane('done', 'done', {observation}),
  ]});
  expect(rows.map(row => [row.next, row.diagnostic.due])).toEqual([
    ['wait_ci', true], ['wait_approval', true], ['hold_scope_mismatch', true],
    ['hold_retry_limit', true], ['ready_local_retry', true], ['wait_ci', false],
    ['wait_approval', false], ['ready_local', false], ['done', false],
  ]);
});

const uncertain = () => ({
  asOf: '2026-12-19T04:35:00Z',
  lanes: [lane('test', 'launch_uncertain', {
    observation: {lastProgress: null, waitSince: '2026-12-19T04:34:00Z', recheckAt: '2026-12-19T05:05:00Z'},
    launchEvidence: {observedAt: '2026-12-19T04:34:30Z', revision: 'a'.repeat(40), receipt: 'b'.repeat(64)},
  })],
});
it.each([false, true])('does not relaunch an uncertain dispatch (due=%s)', due => {
  const input = uncertain();
  if (due) input.asOf = input.lanes[0].observation.recheckAt;
  const out = planQueue(input)[0];
  expect(out.next).toBe('hold_launch_uncertain');
  expect(out.diagnostic).toMatchObject({due, nextCheck: 'inspect_existing_launch_do_not_retry'});
  expect(JSON.stringify(out)).not.toContain(input.lanes[0].launchEvidence.receipt);
});
it.each([
  ['missing evidence', l => {delete l.launchEvidence;}],
  ['invalid receipt', l => {l.launchEvidence.receipt = 'x';}],
  ['future observation', l => {l.launchEvidence.observedAt = '2026-12-19T04:36:00Z';}],
  ['observation before wait', l => {l.launchEvidence.observedAt = '2026-12-19T04:33:00Z';}],
  ['raw extra field', l => {l.launchEvidence.note = 'raw';}],
  ['other lane state', l => {l.state = 'local';}],
  ['invalid calendar date', l => {l.observation.waitSince = '2026-02-30T00:00:00Z';}],
])('rejects uncertain dispatch with %s', (_label, edit) => {
  const input = uncertain();
  edit(input.lanes[0]);
  expect(() => planQueue(input)).toThrow();
});
