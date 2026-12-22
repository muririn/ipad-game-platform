import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makePointer, matchIssue, ownerNotice, readPointer } from './wire.ts';

const correlation = 'd4325282-74f7-4ee7-a3bf-4a83c1f7b643';
const destination = { repositoryId: 101, appId: 202, botUserId: 303 };
const fingerprint = 'v1:NETWORK_TIMEOUT:error';
const row = (fields) => ({
  repositoryId: 101, issueNumber: 400, appId: 202, authorId: 303,
  pullRequest: false, body: '## Observation\nCorrelation: ' + correlation + '\n## Handling',
  ...fields,
});
const scan = (...pages) => ({ destination: { ...destination, private: true, visibility: 'private' }, exhausted: true, pages });

test('queue carries only a bounded canonical pointer, neither content nor identity', () => {
  const pointer = makePointer(fingerprint, 256);
  assert.deepEqual(readPointer(pointer), { version: 1, fingerprint, generation: 256 });
  assert.equal(makePointer(fingerprint, 257), undefined);
  assert.equal(makePointer('v1:UNLISTED:error', 1), undefined);
  assert.equal(makePointer(fingerprint + ':extra', 1), undefined);
  assert.equal(readPointer(pointer.slice(0, -1) + ',"authorization":"PRIVATE"}'), undefined);
  assert.equal(readPointer(pointer.replace('"version":1', '"version":2,"version":1')), undefined);
  assert.equal(readPointer(pointer.replace('256', '2.56e2')), undefined);
  assert.equal(readPointer(' '.repeat(129)), undefined);
});

test('complete destination- and app-bound scan matches exact reserved marker only', () => {
  const observed = matchIssue(destination, correlation, scan([
    row({}),
    row({ issueNumber: 401, authorId: 304 }),
    row({ issueNumber: 402, pullRequest: true }),
    row({ issueNumber: 403, body: 'prefix Correlation: ' + correlation }),
  ]));
  assert.deepEqual(observed, { complete: true, matches: [{ number: 400, correlation, managed: true }] });
  assert.deepEqual(matchIssue(destination, correlation, scan([row({})], [row({ issueNumber: 405, pullRequest: true })])), observed);
  assert.equal(matchIssue(destination, correlation, scan([row({}), row({ issueNumber: 404 })])).matches.length, 2);
});

test('unknown metadata, bad repository or incomplete/oversized pagination cannot approve creation', () => {
  for (const directory of [
    null,
    scan([null]),
    { ...scan([]), exhausted: false },
    { ...scan([]), destination: { ...scan([]).destination, repositoryId: 123 } },
    scan([row({ appId: 999 })]),
    scan([row({ repositoryId: 123 })]),
    scan([row({ body: 'x'.repeat(2049) })]),
    scan(),
    scan([], [], [], [], []),
    scan(Array.from({ length: 101 }, () => row({}))),
  ]) assert.deepEqual(matchIssue(destination, correlation, directory), { complete: false, matches: [] });
  assert.deepEqual(matchIssue(destination, correlation, scan([])), { complete: true, matches: [] });
});

test('owner-notice content, routing boundary and repeat keys stay static', () => {
  const notice = ownerNotice(correlation, 'delivery-uncertain');
  assert.deepEqual(ownerNotice(correlation, 'delivery-uncertain'), notice);
  assert.notEqual(ownerNotice(correlation, 'incident').key, notice.key);
  assert.equal(ownerNotice('private@example.test', 'incident'), undefined);
  assert.equal(ownerNotice(correlation, 'example.test token'), undefined);
  assert.doesNotMatch(JSON.stringify(notice), /@|https?:|recipient|authorization|message/);
});


test('directory reconciliation requires independently observed private visibility', () => {
  const snapshot = scan([row({})]);
  for (const observed of [
    destination,
    { ...snapshot.destination, private: false, visibility: 'public' },
    { ...snapshot.destination, visibility: 'internal' },
    { ...snapshot.destination, private: undefined },
    { ...snapshot.destination, visibility: undefined },
  ]) {
    assert.deepEqual(matchIssue(destination, correlation, { ...snapshot, destination: observed }),
      { complete: false, matches: [] });
  }
  assert.equal(matchIssue(destination, correlation, snapshot).matches.length, 1);
});

test('overlapping repository pages cannot establish a complete scan', () => {
  for (const first of [row({}), row({ authorId: 304 }), row({ pullRequest: true })]) {
    for (const second of [first, { ...first, body: 'changed' }]) {
      assert.deepEqual(matchIssue(destination, correlation, scan([first], [second])),
        { complete: false, matches: [] });
    }
  }
});
