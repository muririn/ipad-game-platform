import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { Readable } from 'node:stream';
import test from 'node:test';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { DynamoScoreStorage } from './storage.ts';
import { sdkDocumentPort } from './sdk-document-port.ts';

const table = 'Scores';
const owner = 'a'.repeat(64);
const proof = 'b'.repeat(64);
const run = { id: 'run1', gameId: 'breakout', boardId: 'default', rulesVersion: 'breakout-v1', seed: 10, expiresAtMs: 60_000 };
const wireRun = {
  PK: {S: 'SCORE#RUN#run1'}, SK: {S: 'RUN'}, ownerDigest: {S: owner}, gameId: {S: 'breakout'},
  boardId: {S: 'default'}, rulesVersion: {S: 'breakout-v1'}, seed: {N: '10'},
  expiresAtMs: {N: '60000'}, purgeAtSec: {N: '86460'},
};
const resp = (body = {}, statusCode = 200) => ({
  response: {
    statusCode,
    headers: {'content-type': 'application/x-amz-json-1.0', 'x-amzn-requestid': 'stub-request'},
    body: Readable.from([Buffer.from(JSON.stringify(body))]),
  },
});

function fixture(handler) {
  const calls = [];
  const client = new DynamoDBClient({
    region: 'ap-northeast-1', endpoint: 'http://127.0.0.1:9', maxAttempts: 1,
    credentials: {accessKeyId: 'stub-only', secretAccessKey: 'stub-only'},
    requestHandler: {
      async handle(request, options) {
        assert.equal(request.hostname, '127.0.0.1');
        assert.equal(typeof options.abortSignal.aborted, 'boolean');
        const operation = request.headers['x-amz-target'].split('.').at(-1);
        const payload = JSON.parse(request.body);
        calls.push({operation, payload});
        return handler(operation, payload, options);
      },
    },
  });
  return {
    calls,
    storage: new DynamoScoreStorage(sdkDocumentPort(DynamoDBDocumentClient.from(client)), table, () => 5_000, async () => {}),
  };
}

test('real SDK serializes guarded issue, strongly consistent reads and bounded atomic rank transaction', async () => {
  const {calls, storage} = fixture((op, data) => {
    if (op === 'GetItem' && data.Key.SK.S === 'RUN') return resp({Item: wireRun});
    if (op === 'Query') return resp({Items: [{displayName: {S: 'Player'}, publicScore: {N: '125'}}]});
    return resp();
  });
  await storage.issue(run, owner);
  assert.deepEqual(await storage.finish(run.id, owner, proof, 'Player', (issued) => {
    assert.deepEqual(issued, run);
    return 125;
  }), {score: 125});
  assert.deepEqual(await storage.top20('breakout', 'default'), [{rank: 1, displayName: 'Player', score: 125}]);
  const issue = calls[0];
  assert.equal(issue.operation, 'PutItem');
  assert.equal(issue.payload.ConditionExpression, 'attribute_not_exists(PK)');
  assert.deepEqual(issue.payload.Item.purgeAtSec, {N: '86460'});
  const reads = calls.filter(({operation}) => operation === 'GetItem');
  assert.equal(reads.length, 3);
  assert(reads.every(({payload}) => payload.ConsistentRead && payload.TableName === table));
  const tx = calls.find(({operation}) => operation === 'TransactWriteItems').payload;
  assert.match(tx.ClientRequestToken, /^[0-9a-f-]{36}$/);
  assert.equal(tx.TransactItems.length, 3);
  assert.deepEqual(tx.TransactItems[0].Update.ExpressionAttributeValues[':digest'], {S: proof});
  assert.match(tx.TransactItems[0].Update.ConditionExpression, /attribute_not_exists\(receiptDigest\)/);
  assert.deepEqual(tx.TransactItems[2].Put.Item.publicScore, {N: '125'});
  assert(!('ownerDigest' in tx.TransactItems[2].Put.Item));
  const ranking = calls.at(-1).payload;
  assert.equal(ranking.Limit, 20);
  assert.equal(ranking.ScanIndexForward && !ranking.ConsistentRead, true);
  assert.equal(ranking.ProjectionExpression, 'displayName, publicScore');
  assert.equal(ranking.IndexName, 'ScoreRankingV1');
  assert.equal(ranking.KeyConditionExpression, 'RankPK = :board AND begins_with(RankSK, :prefix)');
  assert.deepEqual(ranking.ExpressionAttributeValues, {':board': {S: 'SCORE#G#breakout#B#default'}, ':prefix': {S: 'RANK#'}});
  assert.deepEqual(tx.TransactItems[2].Put.Item.PK, {S: 'SCORE#G#breakout#B#default'});
  assert.deepEqual(tx.TransactItems[2].Put.Item.SK, {S: 'OWNER#' + owner});
  assert(tx.TransactItems.every(action => !action.Delete));
});

test('equal/worse actual SDK wire uses UpdateItem shape with no indexed field mutation', async () => {
  const board = 'SCORE#G#breakout#B#default';
  const rank = 'RANK#9999999999999874#000000000000000000000001';
  const {calls, storage} = fixture((op, data) => {
    if (op === 'GetItem' && data.Key.SK.S === 'RUN') return resp({Item: wireRun});
    if (op === 'GetItem' && data.Key.SK.S === 'META') {
      return resp({Item: {PK: {S: board}, SK: {S: 'META'}, seqNum: {S: '000000000000000000000001'}}});
    }
    if (op === 'GetItem' && data.Key.SK.S.startsWith('OWNER#')) {
      return resp({Item: {PK: {S: board}, SK: {S: 'OWNER#' + owner}, bestScore: {N: '125'}, RankSK: {S: rank}}});
    }
    return resp();
  });
  assert.deepEqual(await storage.finish(run.id, owner, proof, 'Not an improvement', () => 60), {score: 60});
  const tx = calls.find(({operation}) => operation === 'TransactWriteItems').payload;
  assert.deepEqual(tx.TransactItems[2], {Update: {
    TableName: table, Key: {PK: {S: board}, SK: {S: 'OWNER#' + owner}},
    ConditionExpression: 'RankSK = :old AND bestScore = :best',
    UpdateExpression: 'SET bestScore = :best',
    ExpressionAttributeValues: {':old': {S: rank}, ':best': {N: '125'}},
  }});
  assert.deepEqual(tx.TransactItems[0].Update.ExpressionAttributeValues[':score'], {N: '60'});
});

test('real SDK surfaces transaction cancellation for guarded reread after an ambiguous write', async () => {
  let committed = false;
  const {calls, storage} = fixture((op, data) => {
    if (op === 'GetItem' && data.Key.SK.S === 'RUN') {
      return resp({Item: committed ? {...wireRun, receiptDigest: {S: proof}, receiptScore: {N: '175'}} : wireRun});
    }
    if (op === 'TransactWriteItems') {
      committed = true;
      return resp({__type: 'com.amazonaws.dynamodb.v20120810#TransactionCanceledException',
        CancellationReasons: [{Code: 'ConditionalCheckFailed'}]}, 400);
    }
    return resp();
  });
  assert.deepEqual(await storage.finish(run.id, owner, proof, 'Player', () => 175), {score: 175});
  assert.equal(calls.filter(({operation}) => operation === 'TransactWriteItems').length, 1);
  assert.equal(calls.filter(({operation, payload}) => operation === 'GetItem' && payload.Key.SK.S === 'RUN').length, 2);
});

test('total service deadline aborts the actual SDK handler signal before its per-operation limit', async () => {
  let received;
  const client = new DynamoDBClient({
    region: 'ap-northeast-1', endpoint: 'http://127.0.0.1:9', maxAttempts: 1,
    credentials: {accessKeyId: 'stub-only', secretAccessKey: 'stub-only'},
    requestHandler: {
      async handle(_request, {abortSignal}) {
        received = abortSignal;
        abortSignal.throwIfAborted();
        return new Promise((_resolve, reject) => {
          abortSignal.addEventListener('abort', () => reject(abortSignal.reason), {once: true});
        });
      },
    },
  });
  const store = new DynamoScoreStorage(sdkDocumentPort(DynamoDBDocumentClient.from(client)), table, () => 5_000, async () => {}, 75);
  await assert.rejects(store.top20('breakout', 'default'), {name: 'StorageError', code: 'RETRY_LATER'});
  assert(received?.aborted);
});
