import { createHash } from 'node:crypto';

export type Replay = Readonly<{
  frames: number;
  inputs: readonly Readonly<{frame: number; buttons: number}>[];
}>;
export type Run = Readonly<{
  runId: string; gameId: string; rulesVersion: string; seed: number; expiresAt: number;
}>;
export type ScoreRules = Readonly<{
  version: string;
  // Return a nonnegative integer score, or null for an invalid/incomplete replay.
  score: (seed: number, replay: Replay) => number | null;
}>;
export type FinishReceipt = Readonly<{score: number}>;
export type RankEntry = Readonly<{rank: number; displayName: string; score: number}>;
export const limits = Object.freeze({
  frames: 36_000, inputs: 4_096, buttons: 0xffff, lifetimeMs: 30 * 60 * 1000,
  displayNameChars: 32, rankEntries: 20,
});

type ErrorCode = 'BAD_REQUEST' | 'UNKNOWN_GAME' | 'RUN_NOT_FOUND' | 'RUN_EXPIRED'
  | 'INVALID_REPLAY' | 'IDEMPOTENCY_MISMATCH';
export class ScoreError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode) { super(code); this.name = 'ScoreError'; this.code = code; }
}

export function id(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value);
}

function fields(value: unknown, keys: string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new ScoreError('BAD_REQUEST');
  }
  if (Reflect.ownKeys(value).length !== keys.length) throw new ScoreError('BAD_REQUEST');
  return Object.fromEntries(keys.map(key => {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (!field || !Object.hasOwn(field, 'value')) throw new ScoreError('BAD_REQUEST');
    return [key, field.value];
  }));
}

function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new ScoreError('BAD_REQUEST');
  }
  return value === 0 ? 0 : value;
}

function validateReplay(value: unknown): Replay {
  const data = fields(value, ['frames', 'inputs']);
  const frames = integer(data.frames, 1, limits.frames);
  if (!Array.isArray(data.inputs) || data.inputs.length > limits.inputs ||
      Reflect.ownKeys(data.inputs).length !== data.inputs.length + 1) {
    throw new ScoreError('BAD_REQUEST');
  }
  const inputs: Replay['inputs'][number][] = [];
  let previous = -1;
  for (let i = 0; i < data.inputs.length; ++i) {
    const row = Object.getOwnPropertyDescriptor(data.inputs, String(i));
    if (!row || !Object.hasOwn(row, 'value')) throw new ScoreError('BAD_REQUEST');
    const input = fields(row.value, ['frame', 'buttons']);
    const frame = integer(input.frame, previous + 1, frames - 1);
    const buttons = integer(input.buttons, 0, limits.buttons);
    inputs.push(Object.freeze({frame, buttons}));
    previous = frame;
  }
  return Object.freeze({frames, inputs: Object.freeze(inputs)});
}

function name(value: unknown): string {
  if (typeof value !== 'string' || value.length > limits.displayNameChars * 2) {
    throw new ScoreError('BAD_REQUEST');
  }
  const clean = value.normalize('NFC').trim();
  if (!clean || Array.from(clean).length > limits.displayNameChars || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(clean)) {
    throw new ScoreError('BAD_REQUEST');
  }
  return clean;
}

export function parseFinishSubmission(replayInput: unknown, displayName: unknown) {
  const replay = validateReplay(replayInput);
  const normalizedName = name(displayName);
  const fingerprint = createHash('sha256').update(JSON.stringify([replay, normalizedName])).digest('hex');
  return {replay, normalizedName, fingerprint};
}
