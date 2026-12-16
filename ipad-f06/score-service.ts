import { randomBytes, randomUUID } from 'node:crypto';
import { id, limits, parseFinishSubmission, ScoreError,
  type FinishReceipt, type RankEntry, type Run, type ScoreRules } from './score-input.ts';
export { limits, ScoreError } from './score-input.ts';
export type { FinishReceipt, RankEntry, Replay, Run, ScoreRules } from './score-input.ts';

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
    const {replay, normalizedName, fingerprint} = parseFinishSubmission(replayInput, displayName);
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
