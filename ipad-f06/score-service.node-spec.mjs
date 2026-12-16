import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryScoreService, limits } from './score-service.ts';

const replay = (buttons = 10) => ({frames: 5, inputs: [{frame: 0, buttons}]});
const rules = {version: 'v1', score: (_, r) => r.inputs[0]?.buttons ?? null};
const service = () => new InMemoryScoreService({breakout: rules, other: rules});
const code = code => ({name: 'ScoreError', code});

test('binds issued seed, rules version and owner; returns narrow receipt', () => {
  let invocation;
  const s = new InMemoryScoreService({breakout: {version: 'v2', score(seed, r) {
    invocation = [seed, r];
    assert.ok(Object.isFrozen(r.inputs[0]));
    return 44;
  }}});
  const run = s.start('owner', 'breakout');
  assert.equal(run.rulesVersion, 'v2');
  assert.notEqual(run.runId, s.start('owner', 'breakout').runId);
  assert.throws(() => s.finish('another', run.runId, null, 'Name'), code('RUN_NOT_FOUND'));
  assert.equal(invocation, undefined);
  assert.deepEqual(s.finish('owner', run.runId, replay(), 'Name'), {score: 44});
  assert.deepEqual(invocation, [run.seed, replay()]);
});

test('rejects unbounded, malformed, sparse and client-scored replays before scorer', () => {
  const s = new InMemoryScoreService({breakout: {version: 'v1', score() { assert.fail('scorer'); }}});
  const {runId} = s.start('owner', 'breakout');
  for (const invalid of [
    null, {...replay(), score: 999}, {frames: Infinity, inputs: []},
    {frames: limits.frames + 1, inputs: []}, {frames: 5, inputs: new Array(limits.inputs + 1)},
    {frames: 5, inputs: new Array(1)}, {frames: 5, inputs: [{frame: 5, buttons: 1}]},
    {frames: 5, inputs: [{frame: 1, buttons: 1}, {frame: 1, buttons: 0}]},
    replay(-1), replay(1.5), replay(limits.buttons + 1), {frames: 5, get inputs() { return assert.fail('getter'); }},
  ]) {
    assert.throws(() => s.finish('owner', runId, invalid, 'Name'), code('BAD_REQUEST'));
  }
  assert.throws(() => s.finish('owner', runId, replay(), 'Name\u0000'), code('BAD_REQUEST'));
  assert.deepEqual(s.ranking('breakout'), []);
});

test('successful finishes are idempotent across expiry; expired uncommitted runs reject', () => {
  let now = 0, calls = 0;
  const s = new InMemoryScoreService({breakout: {version: 'v1', score() { ++calls; return 10; }}}, () => now);
  const {runId, expiresAt} = s.start('owner', 'breakout');
  const pending = s.start('owner', 'breakout').runId;
  assert.deepEqual(s.finish('owner', runId, replay(), ' Café '), {score: 10});
  now = expiresAt;
  assert.deepEqual(s.finish('owner', runId, {inputs: [{buttons: 10, frame: 0}], frames: 5}, 'Cafe\u0301'), {score: 10});
  assert.throws(() => s.finish('owner', runId, replay(11), 'Café'), code('IDEMPOTENCY_MISMATCH'));
  assert.throws(() => s.finish('owner', runId, replay(), 'Other'), code('IDEMPOTENCY_MISMATCH'));
  assert.throws(() => s.finish('owner', pending, replay(), 'Café'), code('RUN_EXPIRED'));
  assert.equal(calls, 1);
  assert.deepEqual(s.ranking('breakout'), [{rank: 1, displayName: 'Café', score: 10}]);
});

test('invalid scores do not commit; zero is valid', () => {
  for (const score of [null, -1, Infinity, NaN, 1.5]) {
    const s = new InMemoryScoreService({breakout: {version: 'v1', score: () => score}});
    const {runId} = s.start('owner', 'breakout');
    assert.throws(() => s.finish('owner', runId, replay(), 'Name'), code('INVALID_REPLAY'));
    assert.deepEqual(s.ranking('breakout'), []);
  }
  const s = service();
  assert.deepEqual(s.finish('owner', s.start('owner', 'breakout').runId, replay(0), 'Name'), {score: 0});
});

test('separates games, uses global finish order for ties, best per owner, and returns only top 20', () => {
  const s = service();
  const finish = (game, owner, score, displayName) =>
    s.finish(owner, s.start(owner, game).runId, replay(score), displayName);
  const earlierRun = s.start('late', 'breakout');
  finish('breakout', 'early', 60, 'Early');
  s.finish('late', earlierRun.runId, replay(60), 'Late');
  finish('breakout', 'early', 50, 'Lower');
  finish('breakout', 'early', 60, 'Equal');
  assert.deepEqual(s.ranking('breakout'), [
    {rank: 1, displayName: 'Early', score: 60},
    {rank: 2, displayName: 'Late', score: 60},
  ]);
  finish('breakout', 'late', 61, 'Improved');
  for (let i = 0; i < 20; ++i) finish('breakout', 'filler' + i, i, 'Guest');
  finish('other', 'early', 100, 'Elsewhere');
  const ranks = s.ranking('breakout');
  assert.equal(ranks.length, 20);
  assert.deepEqual(ranks[0], {rank: 1, displayName: 'Improved', score: 61});
  assert.deepEqual(ranks[19], {rank: 20, displayName: 'Guest', score: 2});
  assert.deepEqual(s.ranking('other'), [{rank: 1, displayName: 'Elsewhere', score: 100}]);
  assert.throws(() => s.start('owner', 'missing'), code('UNKNOWN_GAME'));
});
