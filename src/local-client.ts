import { BOARD, BREAKOUT_GAME_ID, MAX_FRAMES, MAX_INPUTS, breakoutScoreRules, reconstructReplay, type BreakoutReplay } from './breakout-rules';

export type LocalRun = Readonly<{runId: string; gameId: string; rulesVersion: string; seed: number; expiresAt: number}>;
export type RankEntry = Readonly<{rank: number; displayName: string; score: number}>;
export type LocalSave = Readonly<{revision: number; payload: unknown}>;
export const localApiEnabled = import.meta.env.DEV;
const base = '/api/games/' + BREAKOUT_GAME_ID;

export const LOCAL_API_TIMEOUT_MS = 8_000;

async function send<T>(path: string, method = 'GET', serialized?: string): Promise<T> {
  if (!localApiEnabled) throw new Error('LOCAL_API_DISABLED');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LOCAL_API_TIMEOUT_MS);
  try {
    const response = await fetch(path, {
      method, cache: 'no-store', credentials: 'omit', signal: controller.signal,
      ...(serialized === undefined ? {} : {headers: {'Content-Type':'application/json'}, body: serialized}),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({})) as {code?: string};
      throw new Error(payload.code ?? `HTTP_${response.status}`);
    }
    return await response.json() as T;
  } catch (error) {
    if (controller.signal.aborted) throw new Error('API_TIMEOUT', {cause: error});
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export type SaveAttempt = Readonly<{serialized: string}>;
export function createSaveAttempt(expectedRevision: number, requestId: string, payload: unknown): SaveAttempt {
  return Object.freeze({serialized: JSON.stringify({expectedRevision, requestId, payload})});
}

// A matching revision alone is not proof that this replay reached storage.
function sameSaveJson(left: unknown, right: unknown, depth = 0): boolean {
  if (depth > 16) return false;
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left)) {
    return Array.isArray(right) && left.length === right.length &&
      left.every((value, index) => sameSaveJson(value, right[index], depth + 1));
  }
  if (Array.isArray(right)) return false;
  const expected = left as Record<string, unknown>;
  const received = right as Record<string, unknown>;
  const fields = Object.keys(expected);
  return fields.length === Object.keys(received).length &&
    fields.every(key => Object.hasOwn(received, key) && sameSaveJson(expected[key], received[key], depth + 1));
}

export function verifySaveReceipt(attempt: SaveAttempt, result: LocalSave): LocalSave {
  const sent = JSON.parse(attempt.serialized) as {expectedRevision?: number; payload?: unknown} | null;
  if (!sent || !Number.isSafeInteger(sent.expectedRevision) || sent.expectedRevision === undefined ||
      sent.expectedRevision < 0 || sent.expectedRevision >= Number.MAX_SAFE_INTEGER ||
      !result || result.revision !== sent.expectedRevision + 1 ||
      !Object.hasOwn(sent, 'payload') || !sameSaveJson(sent.payload, result.payload)) {
    throw new Error('INVALID_SAVE_RECEIPT');
  }
  return result;
}

export const startRun = () => send<LocalRun>(base + '/runs', 'POST');
export const getSave = () => send<LocalSave | null>(base + '/save');
export const putSave = async (attempt: SaveAttempt) =>
  verifySaveReceipt(attempt, await send<LocalSave>(base + '/save', 'PUT', attempt.serialized));
export const finishRun = (runId: string, replay: BreakoutReplay) =>
  send<{score: number}>('/api/runs/' + encodeURIComponent(runId) + '/finish', 'POST', JSON.stringify({replay, displayName: 'ローカルプレイヤー'}));
export const getRanking = () => send<RankEntry[]>(base + '/ranking');

// Save compact replay data, not authoritative state. Five ASCII characters per
// event keeps a maximal 120s run below the F05 32 KiB limit.
export function encodeCheckpoint(run: LocalRun, replay: BreakoutReplay) {
  const packed = replay.inputs.map(({frame, buttons}) => frame.toString(36).padStart(3, '0') + buttons.toString(36).padStart(2, '0')).join('');
  return {version: 1, run, frames: replay.frames, packed};
}

export function decodeCheckpoint(data: unknown, now = Date.now()) {
  const item = data as {run?: Partial<LocalRun>; frames?: number; packed?: string; version?: number} | null;
  const run = item?.run;
  const frames = item?.frames;
  const {packed} = item ?? {};
  if (item?.version !== 1 || !run || typeof run.runId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(run.runId) ||
      run.gameId !== BREAKOUT_GAME_ID || run.rulesVersion !== breakoutScoreRules.version ||
      typeof run.seed !== 'number' || !Number.isInteger(run.seed) || run.seed < 0 || run.seed > 0xffffffff ||
      typeof run.expiresAt !== 'number' || !Number.isSafeInteger(run.expiresAt) || run.expiresAt <= 0 ||
      typeof frames !== 'number' || !Number.isInteger(frames) || frames < 0 || frames >= MAX_FRAMES ||
      typeof packed !== 'string' || packed.length % 5 !== 0 || packed.length > MAX_INPUTS * 5 ||
      !/^[0-9a-z]*$/.test(packed)) return null;
  const inputs = [];
  for (let i = 0; i < packed.length; i += 5) {
    const frame = Number.parseInt(packed.slice(i, i + 3), 36);
    const buttons = Number.parseInt(packed.slice(i + 3, i + 5), 36);
    if (frame % 2 || buttons < 1 || buttons > BOARD.width + 1) return null;
    inputs.push({frame, buttons});
  }
  const state = reconstructReplay(run.seed, {frames, inputs});
  return state?.status === 'playing' ? {state, run: run as LocalRun, inputs, ranked: now < run.expiresAt} : null;
}

export const localGameApi = {startRun,getSave,putSave,finishRun,getRanking};
export type GameApi = typeof localGameApi;
