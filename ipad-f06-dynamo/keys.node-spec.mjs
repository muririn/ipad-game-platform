import {test} from 'node:test';
import { Buffer } from 'node:buffer';
import assert from 'node:assert/strict';
import {emptySequence, gameKey, nextSequence, ownerKey, rankKey, runKey} from './keys.ts';

test('rank range orders extreme scores and tied finishes in DynamoDB byte order', () => {
  const first = nextSequence(emptySequence);
  const second = nextSequence(first);
  const newest = nextSequence('9'.repeat(23) + '8');
  const expected = [
    rankKey(Number.MAX_SAFE_INTEGER, newest),
    rankKey(11, newest),
    rankKey(10, first),
    rankKey(10, second),
    rankKey(10, newest),
    rankKey(9, first),
    rankKey(0, first),
  ];
  assert.deepEqual([...expected].reverse().sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))), expected);
});

test('separates key namespaces and rejects ambiguous or out-of-range data', () => {
  assert.notEqual(gameKey('ab', 'a'), gameKey('a', 'ba'));
  assert.notEqual(runKey('abc').pk, gameKey('abc', 'season1'));
  assert.match(ownerKey('a'.repeat(64)), /^OWNER#[a-f0-9]{64}$/);
  assert.throws(() => gameKey('AB#C', '1'), RangeError);
  assert.throws(() => ownerKey('raw-subject'), RangeError);
  assert.throws(() => nextSequence('9'.repeat(24)), RangeError);
  assert.throws(() => nextSequence('1'), RangeError);
  for (const value of [-1, 0.01, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => rankKey(value, nextSequence(emptySequence)), RangeError);
  }
  assert.throws(() => rankKey(0, emptySequence), RangeError);
});
