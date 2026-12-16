import { createHash, randomBytes, randomUUID } from 'node:crypto';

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

function id(value: unknown): value is string {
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

type Finished = { fingerprint: string; receipt: FinishReceipt };
type State = { owner: string; run: Run; scorer: ScoreRules['score']; finished?: Finished };
type Best = { displayName: string; score: number; sequence: bigint };

/** Development-only synchronous, single-process service; no persistence. */
export class InMemoryScoreService {
  readonly #rules = new Map<string, ScoreRules>();
  readonly #runs = new Map<string, State>();
  readonly #ranks = new Map<string, Map<string, Best>>();
  readonly #now: () => number;
  #sequence = 0n;

  constructor(rules: Readonly<Record<string, ScoreRules>>, now: () => number = Date.now) {
    this.#now = now;
    for (const [gameId, {version, score}] of Object.entries(rules)) {
      if (!id(gameId) || !id(version) || typeof score !== 'function') throw new ScoreError('BAD_REQUEST');
      this.#rules.set(gameId, {version, score});
    }
  }

  start(owner: string, gameId: string): Run {
    if (typeof owner !== 'string' || !owner || !id(gameId)) throw new ScoreError('BAD_REQUEST');
    const rules = this.#rules.get(gameId);
    if (!rules) throw new ScoreError('UNKNOWN_GAME');
    const run: Run = Object.freeze({
      runId: randomUUID(), gameId, rulesVersion: rules.version,
      seed: randomBytes(4).readUInt32BE(), expiresAt: this.#now() + limits.lifetimeMs,
    });
    this.#runs.set(run.runId, {owner, run, scorer: rules.score});
    return run;
  }

  finish(owner: string, runId: string, replayInput: unknown, displayName: string): FinishReceipt {
    if (!id(runId)) throw new ScoreError('BAD_REQUEST');
    const state = this.#runs.get(runId);
    // Same error for missing and wrong owner, without evaluating replay.
    if (!state || state.owner !== owner) throw new ScoreError('RUN_NOT_FOUND');
    const replay = validateReplay(replayInput);
    const normalizedName = name(displayName);
    const fingerprint = createHash('sha256').update(JSON.stringify([replay, normalizedName])).digest('hex');
    if (state.finished) {
      if (state.finished.fingerprint !== fingerprint) throw new ScoreError('IDEMPOTENCY_MISMATCH');
      return state.finished.receipt;
    }
    if (this.#now() >= state.run.expiresAt) throw new ScoreError('RUN_EXPIRED');
    const score = state.scorer(state.run.seed, replay);
    if (!Number.isSafeInteger(score) || score === null || score < 0) throw new ScoreError('INVALID_REPLAY');
    const receipt: FinishReceipt = Object.freeze({score: score === 0 ? 0 : score});
    const sequence = ++this.#sequence;
    const gameId = state.run.gameId;
    const best = this.#ranks.get(gameId) ?? new Map<string, Best>();
    const current = best.get(owner);
    if (!current || receipt.score > current.score) {
      best.set(owner, {score: receipt.score, displayName: normalizedName, sequence});
    }
    this.#ranks.set(gameId, best);
    state.finished = {fingerprint, receipt};
    return receipt;
  }

  ranking(gameId: string): RankEntry[] {
    if (!this.#rules.has(gameId)) throw new ScoreError('UNKNOWN_GAME');
    return [...(this.#ranks.get(gameId)?.values() ?? [])]
      .sort((a, b) => b.score - a.score || (a.sequence < b.sequence ? -1 : a.sequence > b.sequence ? 1 : 0))
      .slice(0, limits.rankEntries)
      .map(({displayName, score}, i) => ({rank: i + 1, displayName, score}));
  }
}
