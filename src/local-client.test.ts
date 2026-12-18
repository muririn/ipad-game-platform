import { afterEach, expect, it, vi } from 'vitest';
import { BREAKOUT_GAME_ID, breakoutScoreRules, initialState, step } from './breakout-rules';
import { LOCAL_API_TIMEOUT_MS, createSaveAttempt, decodeCheckpoint, encodeCheckpoint, getSave, putSave } from './local-client';

it('restores the exact deterministic gameplay state from a compact save', () => {
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
  const run = {runId: 'run_test', gameId: BREAKOUT_GAME_ID, rulesVersion: breakoutScoreRules.version, seed: 55, expiresAt: 100};
  const state = initialState(run.seed);
  const inputs = [{frame: 0, buttons: 34}, {frame: 40, buttons: 198}];
  for (let n = 0; n < 80; n++) step(state, n < 40 ? 34 : 198);
  const payload = encodeCheckpoint(run, {frames: state.frame, inputs});
  expect(decodeCheckpoint(JSON.parse(JSON.stringify(payload)), 1)).toEqual({state, run, inputs, ranked: true});
  expect(decodeCheckpoint(payload, 100)).toEqual({state, run, inputs, ranked: false});
  expect(decodeCheckpoint({...payload, run: {...run, expiresAt: 0}}, 1)).toBeNull();
  expect(decodeCheckpoint({...payload, packed: 'zzzzz'}, 1)).toBeNull();
  expect(decodeCheckpoint({...payload, version: 2}, 1)).toBeNull();
});

it('reuses the saved request ID, stale revision and exact bytes after a committed write loses its ACK', async () => {
  const { InMemorySaveStore, SaveService } = await import('../ipad-f05/save-service');
  const saves = new SaveService(new InMemorySaveStore());
  const checkpoint = {frames: 42, packed: '01502'};
  const attempt = createSaveAttempt(0, 'lost-ack-0001', checkpoint);
  const bodies: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_path, options: RequestInit) => {
    const body = String(options.body);
    bodies.push(body);
    const committed = await saves.put('test-user', 'breakout', JSON.parse(body));
    if (bodies.length === 1) throw new TypeError('connection closed before ACK');
    return Response.json(committed);
  }));
  await expect(putSave(attempt)).rejects.toThrow('connection closed before ACK');
  expect((await saves.get('test-user', 'breakout'))?.revision).toBe(1);
  checkpoint.frames = 99; // Playback state changing must not mutate the queued snapshot.
  await expect(putSave(attempt)).resolves.toEqual({revision: 1, payload: {frames: 42, packed: '01502'}});
  expect(bodies[1]).toBe(bodies[0]);
  expect(JSON.parse(bodies[1] ?? '{}')).toMatchObject({expectedRevision: 0, requestId: 'lost-ack-0001'});
  expect((await saves.get('test-user', 'breakout'))?.revision).toBe(1);
});

it('aborts a stalled call after the bounded API timeout', async () => {
  vi.useFakeTimers();
  let sentSignal: AbortSignal | null | undefined;
  vi.stubGlobal('fetch', vi.fn((_path, options: RequestInit) => {
    sentSignal = options.signal;
    return new Promise((_resolve, reject) => {
      options.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), {once: true});
    });
  }));
  const expected = expect(getSave()).rejects.toThrow('API_TIMEOUT');
  await vi.advanceTimersByTimeAsync(LOCAL_API_TIMEOUT_MS - 1);
  expect(sentSignal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  await expected;
  expect(sentSignal?.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps the timeout active while response JSON is stalled', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(async (_path, options: RequestInit) => ({
    ok: true,
    json: () => new Promise((_resolve, reject) => {
      options.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), {once: true});
    }),
  })));
  const expected = expect(getSave()).rejects.toThrow('API_TIMEOUT');
  await vi.advanceTimersByTimeAsync(LOCAL_API_TIMEOUT_MS);
  await expected;
});

it('does not acknowledge a response carrying other replay bytes and retries the same request', async () => {
  const attempt = createSaveAttempt(3, 'wrong-ack-0001', {frames: 42, packed: '01502'});
  const send = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({revision: 4, payload: {frames: 41, packed: '01502'}}))
    .mockResolvedValueOnce(Response.json({revision: 4, payload: {packed: '01502', frames: 42}}));
  vi.stubGlobal('fetch', send);
  try {
    await expect(putSave(attempt)).rejects.toThrow(/^INVALID_SAVE_RECEIPT$/);
    await expect(putSave(attempt)).resolves.toMatchObject({revision: 4});
    expect(send.mock.calls.map(([path, request]) => [path, request?.body])).toEqual([
      ['/api/games/breakout/save', attempt.serialized], ['/api/games/breakout/save', attempt.serialized],
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});
