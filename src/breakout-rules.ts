// Shared deterministic rules: integers only, no DOM, timers or randomness.
export const BOARD = { width: 320, height: 440, paddleY: 402, paddleW: 58, radius: 4 };
export const STEP_MS = 1000 / 60;
export const MAX_FRAMES = 7_200;
export const MAX_INPUTS = 4096;
const SCALE = 100;
const PADDLE_STILL = 0;
const START_X = 160;
type Status = 'playing' | 'won' | 'lost';
export type Brick = { x: number; y: number; w: number; h: number; alive: boolean };
export type BreakoutState = {frame: number; paddle: number; x: number; y: number; dx: number; dy: number; score: number; lives: number; status: Status; bricks: Brick[]};
export type BreakoutReplay = Readonly<{frames: number; inputs: readonly Readonly<{frame: number; buttons: number}>[]}>;
export const BREAKOUT_GAME_ID = 'breakout';
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

// Encoded target 1..321, with 0 meaning no movement. Persist only the latest
// changed target at each logical frame, not the raw stream of pointer events.
export function encodeTarget(x: number): number {
  return Number.isFinite(x) ? clamp(Math.round(x), 0, BOARD.width) + 1 : PADDLE_STILL;
}

export function initialState(seed: number): BreakoutState {
  const bricks = Array.from({ length: 24 }, (_, i) => ({x: 17 + (i % 6) * 48, y: 56 + Math.floor(i / 6) * 22, w: 43, h: 15, alive: true}));
  const dx = (120 + (seed >>> 1) % 85) * ((seed >>> 0) % 2 ? -1 : 1);
  return { frame: 0, paddle: START_X, x: START_X * SCALE, y: (BOARD.paddleY - 25) * SCALE, dx, dy: -285, score: 0, lives: 3, status: 'playing', bricks };
}

export function step(s: BreakoutState, target: number): void {
  if (s.status !== 'playing') return;
  s.frame++;
  const { width, height, paddleY, paddleW, radius } = BOARD;
  const half = paddleW / 2;
  if (target !== PADDLE_STILL) s.paddle = clamp(target - 1, half, width - half);
  const lastX = s.x, lastY = s.y;
  s.x += s.dx; s.y += s.dy;
  if (s.x <= radius * SCALE || s.x >= (width - radius) * SCALE) {
    s.x = clamp(s.x, radius * SCALE, (width - radius) * SCALE);
    s.dx = -s.dx;
  }
  if (s.y <= radius * SCALE) { s.y = radius * SCALE; s.dy = Math.abs(s.dy); }

  const paddleEdge = (paddleY - radius) * SCALE;
  if (s.dy > 0 && lastY <= paddleEdge && s.y >= paddleEdge && Math.abs(s.x - s.paddle * SCALE) <= (half + radius) * SCALE) {
    s.y = paddleEdge;
    s.dy = -Math.abs(s.dy);
    const spread = Math.trunc((s.x - s.paddle * SCALE) / 12);
    const minDx = spread < 0 || (spread === 0 && s.dx < 0) ? -85 : 85;
    s.dx = Math.abs(spread) < 85 ? minDx : clamp(spread, -260, 260);
  }
  for (const b of s.bricks) {
    if (!b.alive) continue;
    const left = (b.x - radius) * SCALE, right = (b.x + b.w + radius) * SCALE;
    const top = (b.y - radius) * SCALE, bottom = (b.y + b.h + radius) * SCALE;
    if (s.x < left || s.x > right || s.y < top || s.y > bottom) continue;
    b.alive = false; s.score += 100;
    if (lastY < top || lastY > bottom || (lastX >= left && lastX <= right)) s.dy = -s.dy;
    else s.dx = -s.dx;
    s.x = lastX; s.y = lastY;
    if (!s.bricks.some((brick) => brick.alive)) { s.status = 'won'; return; }
    break;
  }
  if (s.y - radius * SCALE > height * SCALE) {
    s.lives--;
    if (s.lives === 0) { s.status = 'lost'; return; }
    s.x = s.paddle * SCALE; s.y = (paddleY - 25) * SCALE;
    s.dx = -s.dx; s.dy = -285;
  }
  if (s.frame >= MAX_FRAMES) s.status = 'lost';
}

export function reconstructReplay(seed: number, replay: BreakoutReplay): BreakoutState | null {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff || !Number.isInteger(replay.frames) || replay.frames < 0 || replay.frames > MAX_FRAMES || replay.inputs.length > MAX_INPUTS) return null;
  let previousFrame = -1;
  for (const input of replay.inputs) {
    if (!Number.isInteger(input.frame) || input.frame <= previousFrame || input.frame >= replay.frames || !Number.isInteger(input.buttons) || input.buttons < 0 || input.buttons > BOARD.width + 1) return null;
    previousFrame = input.frame;
  }
  const state = initialState(seed);
  let next = 0, target = PADDLE_STILL;
  while (state.frame < replay.frames && state.status === 'playing') {
    const input = replay.inputs[next];
    if (input?.frame === state.frame) { target = input.buttons; next++; }
    step(state, target);
  }
  return state.frame === replay.frames ? state : null;
}

export function verifyReplay(seed: number, replay: BreakoutReplay): number | null {
  const state = reconstructReplay(seed, replay);
  return state && state.status !== 'playing' ? state.score : null;
}

export const breakoutScoreRules = {version: 'breakout-v1', score: verifyReplay};
