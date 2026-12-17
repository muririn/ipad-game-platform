import { expect, it } from 'vitest';
import { InMemorySaveStore, SaveService } from '../ipad-f05/save-service';
import { InMemoryScoreService, limits } from '../ipad-f06/score-service';
import { BREAKOUT_GAME_ID, breakoutScoreRules, initialState, step } from './breakout-rules';
import { createSaveAttempt, decodeCheckpoint, encodeCheckpoint } from './local-client';

it('characterizes saved gameplay and score eligibility at the 30-minute run boundary', async () => {
  let now = 1_000;
  const owner = 'expiry-test-owner';
  const score = new InMemoryScoreService({[BREAKOUT_GAME_ID]: breakoutScoreRules}, () => now);
  const store = new InMemorySaveStore();
  const save = new SaveService(store);
  expect(limits.lifetimeMs).toBe(1_800_000);
  const unsubmitted = score.start(owner, BREAKOUT_GAME_ID);
  const submitted = score.start(owner, BREAKOUT_GAME_ID);
  expect(unsubmitted.expiresAt).toBe(1_801_000);
  function replayFor(seed: number) {
    const state = initialState(seed);
    while (state.status === 'playing') step(state, 0);
    return {frames: state.frame, inputs: []};
  }
  const pendingResult = replayFor(unsubmitted.seed);
  const existingResult = replayFor(submitted.seed);
  const state = initialState(unsubmitted.seed);
  for (let n = 0; n < 60; n++) step(state, 0);
  const checkpoint = encodeCheckpoint(unsubmitted, {frames: state.frame, inputs: []});
  await save.put(owner, BREAKOUT_GAME_ID, JSON.parse(createSaveAttempt(0, 'expiry-checkpoint', checkpoint).serialized));
  now = unsubmitted.expiresAt - 1;
  const accepted = score.finish(owner, submitted.runId, existingResult, 'Expiry test');
  const newClientRead = async () => JSON.parse(JSON.stringify(
    await new SaveService(store).get(owner, BREAKOUT_GAME_ID),
  ));
  expect(decodeCheckpoint((await newClientRead()).payload, now)).toEqual({state, run: unsubmitted, inputs: [], ranked: true});

  now += 1;
  const persistedAtExpiry = await newClientRead();
  expect(persistedAtExpiry).toEqual({revision: 1, payload: checkpoint});
  expect(decodeCheckpoint(persistedAtExpiry.payload, now)).toEqual({state, run: unsubmitted, inputs: [], ranked: false});
  expect(() => score.finish(owner, unsubmitted.runId, pendingResult, 'Expiry test')).toThrow('RUN_EXPIRED');
  expect(score.finish(owner, submitted.runId, existingResult, 'Expiry test')).toEqual(accepted);

  now += 86_400_000;
  const restored = await newClientRead();
  expect(restored).toEqual(persistedAtExpiry);
  expect(decodeCheckpoint(restored.payload, now)?.ranked).toBe(false);
  const next = JSON.parse(createSaveAttempt(restored.revision, 'expiry-continue-01', checkpoint).serialized);
  await expect(save.put(owner, BREAKOUT_GAME_ID, next)).resolves.toEqual({revision: 2, payload: checkpoint});
  await expect(save.put(owner, BREAKOUT_GAME_ID, {...next, requestId: 'expiry-stale-01'})).rejects.toThrow();
  expect(await save.get('another-owner', BREAKOUT_GAME_ID)).toBeNull();
});
