import { expect, it } from 'vitest';
import { BOARD, STEP_MS, initialState, step, verifyReplay, encodeTarget, MAX_FRAMES } from './breakout-rules';
import { emptyClock, frameBudget, boardTarget } from './breakout-clock';

it('wins on final brick and adds exactly one award', () => {
  const state = initialState(42);
  const brick = state.bricks[0]!;
  state.bricks.slice(1).forEach((other) => { other.alive = false; });
  state.x = (brick.x + 10) * 100;
  state.y = (brick.y + brick.h + BOARD.radius) * 100 + 30;
  state.dy = -150;
  step(state, 0);
  expect(state).toMatchObject({ score: 100, status: 'won', frame: 1 });
  step(state, 0);
  expect(state).toMatchObject({ score: 100, frame: 1 });
});

it('loses a life outside the bottom edge and terminates at zero', () => {
  const state = initialState(9);
  for (let remaining = 2; remaining >= 0; remaining--) {
    state.y = (BOARD.height + BOARD.radius) * 100;
    state.dy = 250;
    step(state, 0);
    expect(state.lives).toBe(remaining);
  }
  expect(state.status).toBe('lost');
});

it('replays genuine input, rejects incomplete, padded and malformed input', () => {
  const game = initialState(1337);
  const buttons = encodeTarget(8);
  while (game.status === 'playing') step(game, buttons);
  expect(game.frame).toBeLessThanOrEqual(MAX_FRAMES);
  const replay = {frames: game.frame, inputs: [{frame: 0, buttons}]};
  expect(verifyReplay(1337, replay)).toBe(game.score);
  expect(verifyReplay(1337, {...replay, frames: game.frame - 1})).toBeNull();
  expect(verifyReplay(1337, {...replay, frames: game.frame + 1})).toBeNull();
  expect(verifyReplay(1337, {...replay, inputs: [{frame: 0, buttons: 65535}]})).toBeNull();
});

it('maps touch geometry and does not tick through hidden time after clock reset', () => {
  expect(boardTarget(280, 80, 400, 320)).toBe(160);
  expect(boardTarget(1, 80, 400, 320)).toBe(0);
  expect(boardTarget(1, 0, 0, 320)).toBeNull();
  const clock = emptyClock();
  expect(frameBudget(clock, 0)).toBe(0);
  expect(frameBudget(clock, STEP_MS / 2)).toBe(0);
  expect(frameBudget(clock, STEP_MS)).toBe(1);
  expect(frameBudget(clock, 20_000)).toBe(4);
  const resumed = emptyClock();
  expect(frameBudget(resumed, 50_000)).toBe(0);
  expect(frameBudget(resumed, 50_000 + STEP_MS)).toBe(1);
});
