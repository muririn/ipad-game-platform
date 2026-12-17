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
