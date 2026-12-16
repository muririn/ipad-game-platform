import assert from 'node:assert/strict';
import test from 'node:test';
import { makeLocalApi } from './router.ts';
import { SaveService, InMemorySaveStore } from '../../ipad-f05/save-service.ts';
import { InMemoryScoreService } from '../../ipad-f06/score-service.ts';
const origin = 'http://127.0.0.1:5173';
function harness() {
  const saves = new SaveService(new InMemorySaveStore());
  const scores = new InMemoryScoreService({ breakout: { version: 'fixture-1', score: (_seed, replay) => replay.frames === 20 ? 42 : null } });
  const as = ownerId => {
    const handle = makeLocalApi({origin, ownerId, saves, scores});
    return async (path, method = 'GET', body, headers = {}) => {
      const r = await handle(new globalThis.Request(origin + path, {
        method, headers: { ...body === undefined ? {} : { 'Content-Type': 'application/json' }, ...headers },
        ...body === undefined ? {} : { body: JSON.stringify(body) },
      }));
      assert.equal(r.headers.get('cache-control'), 'no-store');
      return [r.status, await r.json(), r.headers];
    };
  };
  return { alice: as('alice'), bob: as('bob') };
}

test('save and retry, stale write returns 409; other user sees null', async () => {
  const {alice, bob} = harness();
  const path = '/api/games/breakout/save';
  const data = {expectedRevision: 0, requestId: 'test-123', payload: {level: 2}};
  const result = {revision: 1, payload: {level: 2}};
  for (let i = 0; i < 2; ++i) assert.deepEqual((await alice(path, 'PUT', data)).slice(0,2), [200, result]);
  assert.deepEqual((await alice(path)).slice(0,2), [200, result]);
  assert.deepEqual((await bob(path)).slice(0,2), [200, null]);
  assert.deepEqual((await alice(path, 'PUT', {...data, requestId: 'test-456'})).slice(0,2), [409, {code: 'CONFLICT'}]);
});

test('run issuance, owner separation, server scoring, receipt and ranking', async () => {
  const {alice, bob} = harness();
  const [status, run] = await alice('/api/games/breakout/runs', 'POST');
  assert.equal(status, 201);
  assert.equal(run.rulesVersion, 'fixture-1');
  const path = '/api/runs/' + run.runId + '/finish';
  const data = {replay: {frames: 20, inputs: []}, displayName: 'Alice'};
  assert.equal((await bob(path, 'POST', data))[0], 404);
  assert.equal((await alice(path, 'POST', {...data, score: 99}))[0], 400);
  assert.equal((await alice(path, 'POST', {...data, replay: {frames: 10, inputs: []}}))[0], 422);
  for (let i = 0; i < 2; ++i) assert.deepEqual((await alice(path, 'POST', data)).slice(0,2), [200, {score: 42}]);
  assert.deepEqual((await bob('/api/games/breakout/ranking')).slice(0,2), [200, [{rank: 1, score: 42, displayName: 'Alice'}]]);
});

test('reject remote origins, live auth, wrong method, media type, oversized body and malformed JSON', async () => {
  assert.throws(() => makeLocalApi({ origin: 'https://example.com', ownerId: 'alice' }), /loopback/);
  const {alice} = harness();
  const path = '/api/games/breakout/save';
  assert.equal((await alice(path, 'GET', undefined, { Origin: 'https://elsewhere.test' }))[0], 403);
  assert.equal((await alice(path, 'GET', undefined, { 'Sec-Fetch-Site': 'cross-site' }))[0], 403);
  assert.equal((await alice(path, 'GET', undefined, { Authorization: 'Bearer fake', 'X-Owner-Id': 'bob' }))[0], 400);
  assert.equal((await alice(path, 'DELETE'))[2].get('allow'), 'GET, PUT');
  assert.equal((await alice(path, 'PUT', {}, { 'Content-Type': 'text/plain' }))[0], 415);
  assert.equal((await alice(path, 'PUT', 'x'.repeat(300_000)))[0], 413);
  const route = makeLocalApi({origin, ownerId:'local', saves: new SaveService(new InMemorySaveStore()), scores: new InMemoryScoreService({})});
  const malformed = await route(new globalThis.Request(origin + path, {
    method: 'PUT', headers: {'Content-Type': 'application/json'}, body: '{',
  }));
  assert.deepEqual([malformed.status, await malformed.json()], [400, {code: 'INVALID_JSON'}]);
});
