// Run from this directory: node local-api-smoke.mjs (port 5173 must be free).
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { initialState, step } from '../src/breakout-rules.ts';

const server = await createServer();
try {
  await server.listen();
  const origin = 'http://127.0.0.1:5173';
  const call = (path, method = 'GET', body, headers = {}) => globalThis.fetch(origin + path, {
    method,
    headers: {...headers, ...body === undefined ? {} : {'Content-Type': 'application/json'}},
    ...body === undefined ? {} : {body: JSON.stringify(body)},
  });
  const start = await call('/api/games/breakout/runs', 'POST');
  assert.equal(start.status, 201);
  const run = await start.json();
  const state = initialState(run.seed);
  while (state.status === 'playing') step(state, 0);
  const finish = await call('/api/runs/' + run.runId + '/finish', 'POST', {
    replay: {frames: state.frame, inputs: []}, displayName: 'HTTP smoke',
  });
  assert.equal(finish.status, 200);
  assert.deepEqual(await finish.json(), {score: state.score});
  const ranking = await call('/api/games/breakout/ranking');
  assert.deepEqual(await ranking.json(), [{rank: 1, score: state.score, displayName: 'HTTP smoke'}]);

  const savePath = '/api/games/breakout/save';
  const data = {expectedRevision: 0, requestId: 'smoke-0001', payload: {level: 2}};
  const saved = await call(savePath, 'PUT', data);
  assert.equal(saved.status, 200);
  assert.equal(saved.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await (await call(savePath)).json(), {revision: 1, payload: {level: 2}});
  assert.equal((await call(savePath, 'PUT', {...data, requestId: 'smoke-0002'})).status, 409);
  const concurrent = [
    {expectedRevision: 1, requestId: 'smoke-0003', payload: {level: 3}},
    {expectedRevision: 1, requestId: 'smoke-0004', payload: {level: 4}},
  ];
  const outcomes = await Promise.all(concurrent.map(value => call(savePath, 'PUT', value)));
  assert.deepEqual(outcomes.map(outcome => outcome.status).sort(), [200, 409]);
  const winner = concurrent[outcomes.findIndex(outcome => outcome.status === 200)];
  const replay = await call(savePath, 'PUT', winner);
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), {revision: 2, payload: winner.payload});
  assert.deepEqual(await (await call(savePath)).json(), {revision: 2, payload: winner.payload});
  assert.equal((await call(savePath, 'GET', undefined, {Origin: 'https://elsewhere.test'})).status, 403);
  assert.equal((await call(savePath, 'GET', undefined, {Authorization: 'Bearer live'})).status, 400);
  assert.equal((await call(savePath, 'PUT', {data: 'x'.repeat(270_000)})).status, 413);
  globalThis.console.log('HTTP actual-game smoke: OK');
} finally {
  await server.close();
}
