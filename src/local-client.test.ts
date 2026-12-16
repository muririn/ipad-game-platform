import { expect, it } from 'vitest';
import { BREAKOUT_GAME_ID, breakoutScoreRules, initialState, step } from './breakout-rules';
import { decodeCheckpoint, encodeCheckpoint } from './local-client';

it('restores the exact deterministic gameplay state from a compact save', () => {
  const run = {runId: 'run_test', gameId: BREAKOUT_GAME_ID, rulesVersion: breakoutScoreRules.version, seed: 55, expiresAt: 100};
  const state = initialState(run.seed);
  const inputs = [{frame: 0, buttons: 34}, {frame: 40, buttons: 198}];
  for (let n = 0; n < 80; n++) step(state, n < 40 ? 34 : 198);
  const payload = encodeCheckpoint(run, {frames: state.frame, inputs});
  expect(decodeCheckpoint(JSON.parse(JSON.stringify(payload)), 1)).toEqual({state, run, inputs});
  expect(decodeCheckpoint(payload, 100)).toBeNull();
  expect(decodeCheckpoint({...payload, packed: 'zzzzz'}, 1)).toBeNull();
  expect(decodeCheckpoint({...payload, version: 2}, 1)).toBeNull();
});
