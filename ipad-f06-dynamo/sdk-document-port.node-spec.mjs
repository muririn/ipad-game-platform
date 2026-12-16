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
  pk: {S: 'SCORE#RUN#run1'}, sk: {S: 'RUN'}, ownerDigest: {S: owner}, gameId: {S: 'breakout'},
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
    if (op === 'GetItem' && data.Key.sk.S === 'RUN') return resp({Item: wireRun});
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
  assert.equal(issue.payload.ConditionExpression, 'attribute_not_exists(pk)');
  assert.deepEqual(issue.payload.Item.purgeAtSec, {N: '86460'});
  const reads = calls.filter(({operation}) => operation === 'GetItem');
  assert.equal(reads.length, 3);
  assert(reads.every(({payload}) => payload.ConsistentRead && payload.TableName === table));
  const tx = calls.find(({operation}) => operation === 'TransactWriteItems').payload;
  assert.match(tx.ClientRequestToken, /^[0-9a-f-]{36}$/);
  assert.equal(tx.TransactItems.length, 4);
  assert.deepEqual(tx.TransactItems[0].Update.ExpressionAttributeValues[':digest'], {S: proof});
  assert.match(tx.TransactItems[0].Update.ConditionExpression, /attribute_not_exists\(receiptDigest\)/);
  assert.deepEqual(tx.TransactItems[3].Put.Item.publicScore, {N: '125'});
  assert(!('ownerDigest' in tx.TransactItems[3].Put.Item));
  const ranking = calls.at(-1).payload;
  assert.equal(ranking.Limit, 20);
  assert.equal(ranking.ScanIndexForward && ranking.ConsistentRead, true);
  assert.equal(ranking.ProjectionExpression, 'displayName, publicScore');
});

test('real SDK surfaces transaction cancellation for guarded reread after an ambiguous write', async () => {
  let committed = false;
  const {calls, storage} = fixture((op, data) => {
    if (op === 'GetItem' && data.Key.sk.S === 'RUN') {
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
  assert.equal(calls.filter(({operation, payload}) => operation === 'GetItem' && payload.Key.sk.S === 'RUN').length, 2);
});
