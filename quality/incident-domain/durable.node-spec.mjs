import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { URL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { DurableIncidentQueue } from './durable.ts';

const body = JSON.stringify({ code: 'SAVE_CHECK_FAILED', severity: 'warning' });
const other = JSON.stringify({ code: 'NETWORK_TIMEOUT', severity: 'error' });
const empty = { complete: true, matches: [] };

if (!isMainThread) {
  const queue = new DurableIncidentQueue(workerData.file, () => 0);
  const result = queue.browser(workerData.id, body);
  queue.close();
  parentPort.postMessage(result);
}

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'incident-adapter-'));
  const file = join(directory, 'incidents.sqlite');
  const handles = [];
  let now = 0;
  const open = () => {
    const queue = new DurableIncidentQueue(file, () => now);
    handles.push(queue);
    return queue;
  };
  t.after(() => {
    for (const queue of handles) queue.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { file, open, time: (value) => { now = value; } };
}

function result(file, id) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { file, id } });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => { if (code !== 0) reject(new Error('worker failed: ' + code)); });
  });
}

function matched(claim, number) {
  return { complete: true, matches: [{ managed: true, number, correlation: claim.payload.correlationId }] };
}

if (isMainThread) {
  test('concurrent independent connections collapse retry IDs before durable counting', async (t) => {
    const { file, open } = fixture(t);
    const queue = open();
    const ids = Array.from({ length: 10 }, () => randomUUID());
    const updates = await Promise.all([...ids, ...ids].map((id) => result(file, id)));
    assert.equal(updates.filter((item) => item === 'recorded').length, 10);
    assert.equal(updates.filter((item) => item === 'duplicate').length, 10);
    assert.equal(queue.claim().generation, 10);
    assert.equal(open().claim(), undefined);
  });

  test('receipt, aggregate and outbox roll back together on a storage failure', (t) => {
    const { file, open } = fixture(t);
    const queue = open();
    const db = new DatabaseSync(file);
    t.after(() => db.close());
    db.exec("CREATE TRIGGER fail_receipt BEFORE INSERT ON receipts BEGIN SELECT RAISE(ABORT, 'fixture'); END");
    const id = randomUUID();
    assert.throws(() => queue.browser(id, body), /fixture/);
    assert.equal(queue.claim(), undefined);
    db.exec('DROP TRIGGER fail_receipt');
    assert.equal(queue.browser(id, body), 'recorded');
    assert.equal(queue.claim().generation, 1);
  });

  test('expired claims are fenced; acknowledgement cannot lose an in-flight new generation', (t) => {
    const { open, time } = fixture(t);
    const first = open();
    const second = open();
    assert.equal(first.browser(randomUUID(), body), 'recorded');
    const claim = first.claim();
    assert.equal(first.acknowledge(claim), false);
    time(30_000);
    const retry = second.claim();
    assert.equal(retry.generation, 1);
    assert.notEqual(retry.token, claim.token);
    assert.equal(first.reconcile(claim, empty).state, 'stale');
    assert.equal(first.acknowledge(claim), false);
    assert.equal(first.release(claim), false);
    assert.equal(first.lambda(randomUUID(), body), 'recorded');
    assert.deepEqual(second.reconcile(retry, matched(retry, 7)), { state: 'linked', issue: 7 });
    assert.equal(second.acknowledge(retry), true);
    const next = first.claim();
    assert.equal(next.generation, 2);
    assert.equal(next.payload.confidence, 'server-observed');
    assert.deepEqual(first.reconcile(next, empty), { state: 'linked', issue: 7 });
    assert.equal(first.acknowledge(next), true);
    assert.equal(second.claim(), undefined);
    time(0);
    assert.equal(second.acknowledge(retry), false);
  });

  test('create grant survives lost results and reopening; verified match reconciles without duplicate', (t) => {
    const { open, time } = fixture(t);
    const queue = open();
    assert.equal(queue.browser(randomUUID(), body), 'recorded');
    const claim = queue.claim();
    assert.equal(queue.reconcile(claim, { complete: false, matches: [] }).state, 'blocked');
    assert.equal(queue.reconcile(claim, {
      complete: true, matches: [...matched(claim, 7).matches, ...matched(claim, 8).matches],
    }).state, 'blocked');
    assert.equal(queue.reconcile(claim, empty).state, 'create-once');
    assert.equal(queue.reconcile(claim, empty).state, 'blocked');

    time(30_000);
    const restarted = open();
    const retry = restarted.claim();
    assert.equal(restarted.reconcile(retry, empty).state, 'blocked');
    assert.equal(restarted.reconcile(retry, matched(retry, 7)).state, 'linked');
    assert.equal(restarted.acknowledge(retry), true);
    assert.equal(restarted.browser(randomUUID(), other), 'recorded');
    const distinct = restarted.claim();
    assert.equal(restarted.reconcile(distinct, matched(distinct, 7)).state, 'blocked');
    assert.equal(restarted.reconcile(distinct, matched(claim, 9)).state, 'blocked');
  });

  test('release defers blocked work so other fingerprints can advance', (t) => {
    const { open, time } = fixture(t);
    const queue = open();
    queue.browser(randomUUID(), body);
    queue.browser(randomUUID(), other);
    const first = queue.claim();
    assert.equal(queue.release(first), true);
    const second = queue.claim();
    assert.notEqual(second.payload.fingerprint, first.payload.fingerprint);
    time(30_000);
    assert.equal(queue.claim().payload.fingerprint, first.payload.fingerprint);
  });

  test('bad input spends durable throttle and raw private content never crosses persistence or output', (t) => {
    const { file, open, time } = fixture(t);
    const queue = open();
    const marker = 'RAW-PRIVATE-FIXTURE-2026';
    const id = randomUUID();
    const raw = JSON.stringify({
      code: 'SAVE_CHECK_FAILED', severity: 'warning', message: marker, authorization: marker,
      url: 'https://example.test/private?identity=' + marker, source: 'lambda',
    });
    assert.equal(queue.browser(id, raw), 'recorded');
    assert.equal(open().browser(id, body), 'duplicate');
    assert.equal(open().browser(id, other), 'conflict');
    for (let i = 0; i < 57; i++) assert.equal(queue.browser('malformed', null), 'invalid');
    assert.equal(open().browser(randomUUID(), body), 'throttled');
    for (let i = 0; i < 30; i++) assert.equal(queue.lambda('malformed', null), 'invalid');
    assert.equal(open().lambda(randomUUID(), body), 'throttled');
    time(60_000);
    assert.equal(open().browser(randomUUID(), other), 'recorded');
    const payload = queue.claim().payload;
    assert.equal(payload.confidence, 'client-reported');
    assert.doesNotMatch(JSON.stringify(payload), /RAW-PRIVATE|example\.test|identity=|authorization/);
    for (const path of [file, file + '-wal']) {
      const contents = readFileSync(path);
      assert.equal(contents.includes(marker), false);
      assert.equal(contents.includes(id), false);
    }
  });
}
