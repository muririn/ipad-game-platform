import {test} from 'node:test';
import { Buffer } from 'node:buffer';
import assert from 'node:assert/strict';
import {DynamoScoreStorage} from './storage.ts';

const owner = 'a'.repeat(64);
const other = 'b'.repeat(64);
const digest = 'c'.repeat(64);
const code = code => ({name: 'StorageError', code});
const named = name => Object.assign(new Error(name), {name});
const rowId = ({pk, sk}) => JSON.stringify([pk, sk]);

class Fake {
  rows = new Map(); transactions = []; ambiguous = false;
  async get(command) {
    assert.equal(command.ConsistentRead, true);
    return {Item: globalThis.structuredClone(this.rows.get(rowId(command.Key)))};
  }
  async put(cmd) {
    assert.equal(cmd.ConditionExpression, 'attribute_not_exists(pk)');
    const key = rowId(cmd.Item);
    if (this.rows.has(key)) throw named('ConditionalCheckFailedException');
    this.rows.set(key, globalThis.structuredClone(cmd.Item));
  }
  async transactWrite(input) {
    this.transactions.push(input);
    const writes = input.TransactItems.map(item => {
      const [[op, req]] = Object.entries(item);
      const key = rowId(req.Item ?? req.Key);
      const row = this.rows.get(key);
      const vals = req.ExpressionAttributeValues;
      const cond = req.ConditionExpression;
      const accepted =
        cond === 'attribute_not_exists(pk)' ? !row :
        cond === 'attribute_exists(pk)' ? !!row :
        cond === 'seqNum = :current' ? row?.seqNum === vals[':current'] :
        cond === 'rankSk = :old' ? row?.rankSk === vals[':old'] :
        cond === 'ownerDigest = :owner AND expiresAtMs = :expiry AND expiresAtMs > :now AND attribute_not_exists(receiptDigest)' ?
          row?.ownerDigest === vals[':owner'] && row.expiresAtMs === vals[':expiry'] &&
          row.expiresAtMs > vals[':now'] && row.receiptDigest === undefined :
        assert.fail(cond);
      if (!accepted) throw named('TransactionCanceledException');
      return {key, op, row, vals, item: req.Item};
    });
    assert.equal(new Set(writes.map(w => w.key)).size, writes.length);
    for (const {key, op, row, vals, item} of writes) {
      if (op === 'Put') this.rows.set(key, globalThis.structuredClone(item));
      if (op === 'Delete') this.rows.delete(key);
      if (op === 'Update') this.rows.set(key, {...row, receiptDigest: vals[':digest'], receiptScore: vals[':score']});
    }
    if (this.ambiguous) {
      this.ambiguous = false;
      throw named('TimeoutError');
    }
  }
  async query(cmd) {
    assert.equal(cmd.ConsistentRead, true);
    assert.equal(cmd.ScanIndexForward, true);
    assert.equal(cmd.Limit, 20);
    assert.equal(cmd.KeyConditionExpression, 'pk = :board AND begins_with(sk, :prefix)');
    assert.equal(cmd.ProjectionExpression, 'displayName, publicScore');
    return {Items: [...this.rows.values()]
      .filter(r => r.pk === cmd.ExpressionAttributeValues[':board'] && r.sk.startsWith(cmd.ExpressionAttributeValues[':prefix']))
      .sort((a, b) => Buffer.compare(Buffer.from(a.sk), Buffer.from(b.sk)))
      .slice(0, cmd.Limit)};
  }
}

function fixture() {
  let now = 1_000;
  const fake = new Fake();
  const storage = new DynamoScoreStorage(fake, 'game-table', () => now, async () => {});
  const issue = (id, who = owner, boardId = 's1') => storage.issue(
    {id, gameId: 'breakout', boardId, rulesVersion: 'v2', seed: 71, expiresAtMs: 3_000}, who, 3_000);
  const finish = (id, score, who = owner, name = id) => storage.finish(id, who, digest, name, () => score);
  const rank = () => storage.top20('breakout', 's1');
  return {fake, storage, issue, finish, rank, time: value => {now = value;}};
}

test('recovers a committed timeout, does not rescore, and hides ownership', async () => {
  const {fake, storage, issue, rank} = fixture();
  await issue('first');
  await assert.rejects(issue('first'), {name: 'ConditionalCheckFailedException'});
  fake.ambiguous = true;
  assert.deepEqual(await storage.finish('first', owner, digest, 'Kai', run => {
    assert.deepEqual(run, {id: 'first', gameId: 'breakout', boardId: 's1', rulesVersion: 'v2', seed: 71, expiresAtMs: 3_000});
    return 100;
  }), {score: 100});
  assert.deepEqual(await storage.finish('first', owner, digest, 'Kai', () => assert.fail()), {score: 100});
  await assert.rejects(storage.finish('first', owner, 'd'.repeat(64), 'Kai', () => assert.fail()), code('IDEMPOTENCY_MISMATCH'));
  await assert.rejects(storage.finish('first', other, digest, 'Kai', () => assert.fail()), code('RUN_NOT_FOUND'));
  assert.equal(fake.transactions.length, 1);
  assert.deepEqual(await rank(), [{rank: 1, displayName: 'Kai', score: 100}]);
});

test('races synchronize retries, preserve ties, compare personal bests and isolate boards', async () => {
  const {fake, storage, issue, finish, rank} = fixture();
  await issue('one'); await issue('two', other);
  await Promise.all([finish('one', 20), finish('two', 20, other)]);
  assert.ok(fake.transactions.length >= 3);
  assert.equal(new Set(fake.transactions.map(t => t.ClientRequestToken)).size, fake.transactions.length);
  assert.deepEqual(await rank(), [{rank: 1, displayName: 'one', score: 20}, {rank: 2, displayName: 'two', score: 20}]);
  await issue('upgrade'); await issue('alternative'); await issue('other-board', owner, 's2');
  await Promise.all([finish('upgrade', 70), finish('alternative', 65), finish('other-board', 900)]);
  await issue('equal'); await finish('equal', 70);
  assert.ok(fake.transactions.at(-1).TransactItems.some(t => t.ConditionCheck));
  assert.deepEqual(await rank(), [{rank: 1, displayName: 'upgrade', score: 70}, {rank: 2, displayName: 'two', score: 20}]);
  assert.deepEqual(await storage.top20('breakout', 's2'), [{rank: 1, displayName: 'other-board', score: 900}]);
});

test('checks expiry before and after scoring, retains accepted receipts only until purge cutoff', async () => {
  const {fake, storage, issue, finish, time} = fixture();
  await issue('finished'); await finish('finished', 10);
  await issue('expired'); await issue('in-flight');
  await assert.rejects(storage.finish('in-flight', owner, digest, 'Name', () => { time(3_000); return 100; }), code('RUN_EXPIRED'));
  await assert.rejects(storage.finish('expired', owner, digest, 'Name', () => assert.fail()), code('RUN_EXPIRED'));
  assert.deepEqual(await finish('finished', 10), {score: 10});
  assert.equal(fake.transactions.length, 1);
  time(6_000);
  await assert.rejects(finish('finished', 10), code('RUN_NOT_FOUND'));
});

test('bounds conflict retries and does not retry a non-retryable transaction error', async () => {
  const {fake, issue, finish} = fixture();
  await issue('one');
  fake.transactWrite = async input => {
    fake.transactions.push(input);
    throw named('TransactionCanceledException');
  };
  await assert.rejects(finish('one', 11), code('RETRY_LATER'));
  assert.equal(fake.transactions.length, 4);
  fake.transactWrite = async () => { throw named('ValidationException'); };
  await assert.rejects(finish('one', 11), {name: 'ValidationException'});
});

test('queries exactly the top 20; invalid verification cannot write a score', async () => {
  const {fake, issue, finish, rank} = fixture();
  await issue('bad');
  await assert.rejects(finish('bad', Infinity), code('INVALID_SCORE'));
  assert.equal(fake.transactions.length, 0);
  for (let i = 0; i < 23; ++i) {
    const who = i.toString(16).padStart(64, '0');
    await issue('run' + i, who);
    await finish('run' + i, i, who, 'Player' + i);
  }
  const entries = await rank();
  assert.equal(entries.length, 20);
  assert.deepEqual(entries[0], {rank: 1, displayName: 'Player22', score: 22});
  assert.deepEqual(entries[19], {rank: 20, displayName: 'Player3', score: 3});
});
