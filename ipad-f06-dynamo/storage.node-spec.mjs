import {test} from 'node:test';
import { Buffer } from 'node:buffer';
import assert from 'node:assert/strict';
import {DynamoScoreStorage} from './storage.ts';

const owner = 'a'.repeat(64);
const other = 'b'.repeat(64);
const digest = 'c'.repeat(64);
const code = code => ({name: 'StorageError', code});
const named = name => Object.assign(new Error(name), {name});
const rowId = ({PK, SK}) => JSON.stringify([PK, SK]);

class Fake {
  rows = new Map(); transactions = []; ambiguous = false;
  async get(command) {
    assert.equal(command.ConsistentRead, true);
    return {Item: globalThis.structuredClone(this.rows.get(rowId(command.Key)))};
  }
  async put(cmd) {
    assert.equal(cmd.ConditionExpression, 'attribute_not_exists(PK)');
    const key = rowId(cmd.Item);
    if (this.rows.has(key)) throw named('ConditionalCheckFailedException');
    this.rows.set(key, globalThis.structuredClone(cmd.Item));
  }
  async transactWrite(input) {
    this.transactions.push(input);
    const writes = input.TransactItems.map(item => {
      const [[op, req]] = Object.entries(item);
      assert.ok(['Put', 'Update'].includes(op), 'runtime boundary permits only PutItem/UpdateItem transaction actions');
      const key = rowId(req.Item ?? req.Key);
      const row = this.rows.get(key);
      const vals = req.ExpressionAttributeValues;
      const cond = req.ConditionExpression;
      const accepted =
        cond === 'attribute_not_exists(PK)' ? !row :
        cond === 'seqNum = :current' ? row?.seqNum === vals[':current'] :
        cond === 'RankSK = :old' ? row?.RankSK === vals[':old'] :
        cond === 'RankSK = :old AND bestScore = :best' ? row?.RankSK === vals[':old'] && row.bestScore === vals[':best'] :
        cond === 'ownerDigest = :owner AND expiresAtMs = :expiry AND expiresAtMs > :now AND attribute_not_exists(receiptDigest)' ?
          row?.ownerDigest === vals[':owner'] && row.expiresAtMs === vals[':expiry'] &&
          row.expiresAtMs > vals[':now'] && row.receiptDigest === undefined :
        assert.fail(cond);
      if (!accepted) throw named('TransactionCanceledException');
      return {key, op, row, vals, item: req.Item, update: req.UpdateExpression};
    });
    assert.equal(new Set(writes.map(w => w.key)).size, writes.length);
    for (const {key, op, row, vals, item, update} of writes) {
      if (op === 'Put') this.rows.set(key, globalThis.structuredClone(item));
      else if (update === 'SET receiptDigest = :digest, receiptScore = :score') {
        this.rows.set(key, {...row, receiptDigest: vals[':digest'], receiptScore: vals[':score']});
      } else {
        assert.equal(update, 'SET bestScore = :best');
        assert.equal(row.bestScore, vals[':best']);
        this.rows.set(key, {...row, bestScore: vals[':best']});
      }
    }
    if (this.ambiguous) {
      this.ambiguous = false;
      throw named('TimeoutError');
    }
  }
  async query(cmd) {
    assert.equal(cmd.ConsistentRead, false);
    assert.equal(cmd.IndexName, 'ScoreRankingV1');
    assert.equal(cmd.ScanIndexForward, true);
    assert.ok([1, 20].includes(cmd.Limit));
    assert.equal(cmd.KeyConditionExpression, 'RankPK = :board AND begins_with(RankSK, :prefix)');
    assert.equal(cmd.ProjectionExpression, 'displayName, publicScore');
    return {Items: [...this.rows.values()]
      .filter(r => r.RankPK === cmd.ExpressionAttributeValues[':board'] && r.RankSK.startsWith(cmd.ExpressionAttributeValues[':prefix']))
      .sort((a, b) => Buffer.compare(Buffer.from(a.RankSK), Buffer.from(b.RankSK)))
      .slice(0, cmd.Limit).map(({displayName, publicScore}) => ({displayName, publicScore}))};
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
  assert.ok(fake.transactions.every(t => t.TransactItems.length === 3 && t.TransactItems.every(action => !action.Delete)));
  assert.equal([...fake.rows.values()].filter(row => row.RankPK?.endsWith('#s1')).length, 2);
  assert.equal(fake.transactions.at(-1).TransactItems[2].Update.UpdateExpression, 'SET bestScore = :best');
  assert.deepEqual(await rank(), [{rank: 1, displayName: 'upgrade', score: 70}, {rank: 2, displayName: 'two', score: 20}]);
  assert.deepEqual(await storage.top20('breakout', 's2'), [{rank: 1, displayName: 'other-board', score: 900}]);
});

test('equal/worse finishes and duplicate delivery do not change any owner fields or public ties', async () => {
  const {fake, issue, finish, rank} = fixture();
  await issue('first'); await finish('first', 70);
  await issue('tied-by-other', other); await finish('tied-by-other', 70, other);
  const ownerEntry = [...fake.rows.entries()].find(([, row]) => row.SK === 'OWNER#' + owner);
  const [key, original] = ownerEntry;
  await issue('equal'); await issue('lower');
  assert.deepEqual(await finish('equal', 70, owner, 'No rename'), {score: 70});
  fake.ambiguous = true; // server commits the no-op owner update, receipt and META before timeout
  assert.deepEqual(await finish('lower', 3, owner, 'No rename'), {score: 3});
  const count = fake.transactions.length;
  assert.deepEqual(await finish('lower', 999, owner, 'No rename'), {score: 3});
  assert.equal(fake.transactions.length, count);
  assert.deepEqual(fake.rows.get(key), original);
  assert.deepEqual(await rank(), [{rank: 1, displayName: 'first', score: 70},
    {rank: 2, displayName: 'tied-by-other', score: 70}]);
});

test('stale worse finish retries after a concurrent improved best and never rolls back the winner', async () => {
  const {fake, issue, finish, rank} = fixture();
  await issue('first'); await finish('first', 70);
  await issue('worse'); await issue('better');
  const transact = fake.transactWrite.bind(fake);
  let raced = false;
  fake.transactWrite = async input => {
    const [receipt, , owner] = input.TransactItems;
    if (receipt.Update.Key.PK === 'SCORE#RUN#worse' && !raced) {
      raced = true;
      assert.equal(owner.Update.ExpressionAttributeValues[':best'], 70);
      await finish('better', 90);
      await assert.rejects(transact(input), {name: 'TransactionCanceledException'});
      assert.equal(fake.rows.get(rowId(receipt.Update.Key)).receiptScore, undefined);
      throw named('TransactionCanceledException');
    }
    return transact(input);
  };
  assert.deepEqual(await finish('worse', 55), {score: 55});
  assert.equal(raced, true);
  assert.equal(fake.transactions.at(-1).TransactItems[2].Update.ExpressionAttributeValues[':best'], 90);
  assert.deepEqual(await rank(), [{rank: 1, displayName: 'better', score: 90}]);
});

test('no-op owner CAS rejects changed or missing owner rows atomically even if META is unchanged', async () => {
  for (const drift of ['missing', 'different score', 'different rank key']) {
    const {fake, issue, finish} = fixture();
    await issue('first'); await finish('first', 70);
    await issue('worse');
    const transact = fake.transactWrite.bind(fake);
    fake.transactWrite = async input => {
      const key = rowId(input.TransactItems[2].Update.Key);
      const before = fake.rows.get(key);
      if (drift === 'missing') fake.rows.delete(key); // simulate a stale read, never a store operation
      if (drift === 'different score') fake.rows.set(key, {...before, bestScore: 71});
      if (drift === 'different rank key') fake.rows.set(key, {...before, RankSK: before.RankSK.slice(0, -1) + '9'});
      try { return await transact(input); }
      finally { fake.rows.set(key, before); }
    };
    const before = globalThis.structuredClone(fake.rows);
    await assert.rejects(finish('worse', 55), code('RETRY_LATER'));
    assert.equal(fake.transactions.length, 5);
    assert.deepEqual(fake.rows, before, drift);
  }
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

test('readiness rejects a missing index without falling back or disturbing base data', async () => {
  const {fake, storage, issue, finish} = fixture();
  await storage.assertRankingReady('breakout', 's1');
  await issue('one');
  await finish('one', 25);
  let queryCalls = 0;
  fake.query = async input => {
    queryCalls++;
    assert.equal(input.IndexName, 'ScoreRankingV1');
    throw Object.assign(new Error('The table does not have the specified index: ScoreRankingV1'), {name: 'ValidationException'});
  };
  await assert.rejects(storage.assertRankingReady('breakout', 's1'), code('RANKING_UNAVAILABLE'));
  await assert.rejects(storage.top20('breakout', 's1'), code('RANKING_UNAVAILABLE'));
  assert.equal(queryCalls, 2);
  assert.deepEqual(await finish('one', 25), {score: 25});
  assert.equal(fake.transactions.length, 1);
});

test('one deadline covers a stalled transaction and prevents another write attempt', async () => {
  const fake = new Fake();
  const storage = new DynamoScoreStorage(fake, 'game-table', () => 1_000, async () => {}, 20);
  await storage.issue({id: 'stall', gameId: 'breakout', boardId: 's1', rulesVersion: 'v2', seed: 71, expiresAtMs: 3_000}, owner);
  let signal;
  fake.transactWrite = (_input, abortSignal) => {
    signal = abortSignal;
    return new Promise((_resolve, reject) => {
      abortSignal.addEventListener('abort', () => reject(abortSignal.reason), {once: true});
    });
  };
  await assert.rejects(storage.finish('stall', owner, digest, 'Name', () => 50), code('RETRY_LATER'));
  assert(signal.aborted);
  assert.equal(fake.transactions.length, 0);
});

test('malformed projected rank withholds the entire result', async () => {
  const valid={displayName:'Player',publicScore:0};
  for (const bad of [{displayName:'Other'}, {publicScore:0},
    {displayName:'   ',publicScore:0}, {displayName:'Other',publicScore:-1},
    {displayName:'Other',publicScore:'0'}, {displayName:'Other',publicScore:0.5}]) {
    const storage=new DynamoScoreStorage({query:async()=>({Items:[valid,bad]})},'GameData');
    await assert.rejects(storage.top20('breakout','s1'), code('RANKING_UNAVAILABLE'));
  }
  const storage=new DynamoScoreStorage({query:async()=>({Items:[valid]})},'GameData');
  assert.deepEqual(await storage.top20('breakout','s1'),[{rank:1,displayName:'Player',score:0}]);
});
