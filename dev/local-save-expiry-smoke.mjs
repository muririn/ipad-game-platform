// Run from repository root with Node 24 (uses an ephemeral loopback port):
// node dev/local-save-expiry-smoke.mjs
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { request } from 'node:http';
import { createServer } from 'vite';
import { devHost, devPort, localApiPlugin } from './local-api-plugin.ts';
import { initialState, step } from '../src/breakout-rules.ts';

const realNow = Date.now;
let now = realNow();
let server;
try {
  // The score service captures its clock at construction. Keep this override in
  // this standalone smoke process; never replace the development server clock.
  Date.now = () => now;
  const startedAt = now;
  server = await createServer({
    configFile: false,
    plugins: [localApiPlugin()],
    server: {host: devHost, port: 0, strictPort: true, ws: false},
    optimizeDeps: {noDiscovery: true, include: []},
  });
  await server.listen();
  const { createSaveAttempt, decodeCheckpoint, encodeCheckpoint } = await server.ssrLoadModule('/src/local-client.ts');
  const address = server.httpServer?.address();
  assert.ok(address && typeof address !== 'string' && address.port > 0);
  const origin = 'http://' + devHost + ':' + address.port;
  // The plugin still validates the canonical logical Host; the OS-assigned
  // socket port keeps parallel tests and a running dev server independent.
  const host = devHost + ':' + devPort;
  const base = '/api/games/breakout';
  // Node HTTP retains the explicit Host header (fetch rewrites it).
  const call = (path, method = 'GET', body) => new Promise((resolve, reject) => {
    const req = request(origin + path, {
      method, agent: false, signal: globalThis.AbortSignal.timeout(5000),
      headers: {Host: host, ...(body === undefined ? {} : {'Content-Type': 'application/json'})},
    }, async (res) => {
      try {
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        resolve(new globalThis.Response(Buffer.concat(chunks), {
          status: res.statusCode, headers: res.headers,
        }));
      } catch (error) { reject(error); }
    });
    req.once('error', reject);
    req.end(body);
  });
  const start = await call(base + '/runs', 'POST');
  assert.equal(start.status, 201);
  const run = await start.json();
  assert.equal(run.expiresAt - startedAt, 30 * 60_000);
  const writeSave = (revision, requestId, state, inputs = []) =>
    call(base + '/save', 'PUT', createSaveAttempt(revision, requestId,
      encodeCheckpoint(run, {frames: state.frame, inputs})).serialized);
  const readSave = async () => {
    const response = await call(base + '/save');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  };
  const firstState = initialState(run.seed);
  step(firstState, 0);
  const firstSave = await writeSave(0, 'expiry-http-smoke-1', firstState);
  assert.equal(firstSave.status, 200);
  const firstReceipt = await firstSave.json();

  // A second view started from revision zero, but has different progress.
  // The stale write must not replace the saved replay or become a success.
  const otherState = initialState(run.seed);
  step(otherState, 0);
  step(otherState, 0);
  const staleSave = await writeSave(0, 'expiry-http-smoke-competing', otherState);
  assert.equal(staleSave.status, 409);
  assert.deepEqual(await staleSave.json(), {code: 'CONFLICT'});
  const winner = await readSave();
  assert.deepEqual(winner, firstReceipt);
  assert.equal(decodeCheckpoint(winner.payload)?.state.frame, 1);

  now = run.expiresAt - 1;
  const before = await readSave();
  assert.deepEqual(before, firstReceipt);
  assert.deepEqual(decodeCheckpoint(before.payload), {state: firstState, run, inputs: [], ranked: true});

  now = run.expiresAt;
  const after = await readSave();
  assert.deepEqual(after, firstReceipt);
  const restored = decodeCheckpoint(after.payload);
  assert.deepEqual(restored, {state: firstState, run, inputs: [], ranked: false});
  step(restored.state, 0);
  const nextSave = await writeSave(after.revision, 'expiry-http-smoke-2', restored.state, restored.inputs);
  assert.equal(nextSave.status, 200);
  const nextReceipt = await nextSave.json();
  assert.equal(nextReceipt.revision, 2);
  assert.deepEqual(await readSave(), nextReceipt);
  assert.equal(decodeCheckpoint(nextReceipt.payload)?.state.frame, 2);
  assert.equal(decodeCheckpoint(nextReceipt.payload)?.ranked, false);

  // The service sees a valid terminal replay but still refuses a new score.
  const terminal = initialState(run.seed);
  while (terminal.status === 'playing') step(terminal, 0);
  const rejected = await call('/api/runs/' + run.runId + '/finish', 'POST', JSON.stringify({
    replay: {frames: terminal.frame, inputs: []}, displayName: 'Expiry HTTP smoke',
  }));
  assert.equal(rejected.status, 410);
  assert.deepEqual(await rejected.json(), {code: 'RUN_EXPIRED'});
  const ranking = await call(base + '/ranking');
  assert.equal(ranking.status, 200);
  assert.deepEqual(await ranking.json(), []);
  globalThis.console.log('HTTP expired save / unranked continuation smoke: OK');
} finally {
  Date.now = realNow;
  await server?.close();
}
