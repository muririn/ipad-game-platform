import test from 'node:test';
import assert from 'node:assert/strict';
import { SaveService, InMemorySaveStore } from './save-service.ts';
const setup = () => new SaveService(new InMemorySaveStore());
const request = (expectedRevision, requestId, payload) => ({ expectedRevision, requestId, payload });

test('save, recover, retry after newer revision, reject changed retry, isolate games and users', async () => {
  const saves = setup();
  const first = { level: 2, nested: { balls: 3 } };
  assert.equal(await saves.get('alice', 'breakout'), null);
  const original = await saves.put('alice', 'breakout', request(0, 'req-0001', first));
  first.nested.balls = 99;
  original.payload.nested.balls = 99;
  const restored = await saves.get('alice', 'breakout');
  assert.deepEqual(restored, { revision: 1, payload: { level: 2, nested: { balls: 3 } } });
  restored.payload.nested.balls = 88;
  assert.equal(await saves.get('bob', 'breakout'), null);
  assert.equal(await saves.get('alice', 'different'), null);
  await saves.put('bob', 'breakout', request(0, 'req-0001', { level: 1 }));
  await saves.put('alice', 'breakout', request(1, 'req-0002', { level: 3 }));
  assert.deepEqual(await saves.put('alice', 'breakout', request(0, 'req-0001', { nested: { balls: 3 }, level: 2 })), {
    revision: 1, payload: { level: 2, nested: { balls: 3 } },
  });
  await assert.rejects(saves.put('alice', 'breakout', request(0, 'req-0001', { level: 99 })), { code: 'IDEMPOTENCY_MISMATCH' });
  assert.equal((await saves.get('alice', 'breakout')).payload.level, 3);
  assert.equal((await saves.get('bob', 'breakout')).payload.level, 1);
});

test('concurrent conflicting writes cannot overwrite each other; can recover', async () => {
  const saves = setup();
  const results = await Promise.allSettled([
    saves.put('alice', 'breakout', request(0, 'req-0001', 12)),
    saves.put('alice', 'breakout', request(0, 'req-0002', 13)),
  ]);
  assert.equal(results.filter(x => x.status === 'fulfilled').length, 1);
  assert.equal(results.find(x => x.status === 'rejected').reason.code, 'CONFLICT');
  const { revision } = await saves.get('alice', 'breakout');
  assert.equal((await saves.put('alice', 'breakout', request(revision, 'req-0003', 14))).revision, 2);
});

test('reject invalid fields, bad revision, invalid JSON and oversized Unicode', async () => {
  const saves = setup();
  for (const input of [
    null, {}, { ...request(0, 'req-0001', 1), ownerId: 'bob' },
    request(-1, 'req-0001', 1), request(0, 'short', 1),
    request(0, 'req-0001', Infinity), request(0, 'req-0001', { a: undefined }),
    request(0, 'req-0001', { text: '🧱'.repeat(9000) }),
  ]) await assert.rejects(saves.put('alice', 'breakout', input), { code: 'BAD_REQUEST' });
  assert.equal(await saves.get('alice', 'breakout'), null);
});
