import test from 'node:test';
import assert from 'node:assert/strict';
import {App} from 'aws-cdk-lib';
import {Template} from 'aws-cdk-lib/assertions';
import {DynamoScoreStorage, SCORE_RANK_INDEX} from '../../ipad-f06-dynamo/storage.ts';
import {makeStack} from './app.mjs';

function profile(freshProject) {
  const stack = makeStack(new App(), {freshProject});
  const tables = Template.fromStack(stack).findResources('AWS::DynamoDB::Table');
  assert.deepEqual(Object.keys(tables), ['Data']);
  assert.equal(tables.Data.DeletionPolicy, 'Retain');
  assert.equal(tables.Data.UpdateReplacePolicy, 'Retain');
  return {name: stack.stackName, table: tables.Data.Properties};
}

const legacy = profile(false);
const fresh = profile(true);

test('Data keeps its identity unless the caller explicitly chooses a fresh install', () => {
  assert.equal(legacy.name, 'IpadGameStorage');
  assert.equal(Object.hasOwn(legacy.table, 'TableName'), false);
  assert.equal(fresh.name, 'ipad-game-app-storage');
  assert.equal(fresh.table.TableName, 'ipad-game-data');
  assert.deepEqual(fresh.table, {...legacy.table, TableName:'ipad-game-data', Tags:[{Key:'IpadGameBudgetScope',Value:'production'},{Key:'Project',Value:'ipad-game'}]});
  assert.throws(() => makeStack(new App(), {freshProject:'false'}), TypeError);
});
test('sparse ranking index is additive and has independent rate ceilings', () => {
  const data = legacy.table;
  assert.equal(data.BillingMode, 'PAY_PER_REQUEST');
  assert.equal(data.DeletionProtectionEnabled, true);
  assert.equal(data.PointInTimeRecoverySpecification.PointInTimeRecoveryEnabled, true);
  assert.equal(Object.hasOwn(data,'TimeToLiveSpecification'),false);
  assert.deepEqual(data.AttributeDefinitions, ['PK','SK','RankPK','RankSK'].map(
    AttributeName => ({AttributeName, AttributeType:'S'})));
  assert.deepEqual(data.KeySchema, [{AttributeName:'PK',KeyType:'HASH'},{AttributeName:'SK',KeyType:'RANGE'}]);
  assert.deepEqual(data.GlobalSecondaryIndexes, [{
    IndexName:'ScoreRankingV1',
    KeySchema:[{AttributeName:'RankPK',KeyType:'HASH'},{AttributeName:'RankSK',KeyType:'RANGE'}],
    Projection:{ProjectionType:'INCLUDE',NonKeyAttributes:['displayName','publicScore']},
    OnDemandThroughput:{MaxReadRequestUnits:20,MaxWriteRequestUnits:20},
  }]);
});

test('adapter queries the synthesized GSI, hides the implicitly projected keys and fails closed', async () => {
  const data = fresh.table;
  const [index] = data.GlobalSecondaryIndexes;
  const [hash,range] = index.KeySchema;
  assert.equal(index.IndexName, SCORE_RANK_INDEX);
  const observed = [];
  const port = {async query(input) {
    observed.push(input.Limit);
    assert.equal(input.TableName, data.TableName);
    assert.equal(input.IndexName, index.IndexName);
    assert.equal(input.ConsistentRead, false);
    assert.equal(input.ScanIndexForward, true);
    assert.equal(input.KeyConditionExpression,
      hash.AttributeName + ' = :board AND begins_with(' + range.AttributeName + ', :prefix)');
    assert.deepEqual(input.ProjectionExpression.split(', '), index.Projection.NonKeyAttributes);
    return {Items: [{PK:'private', SK:'private', RankPK:'private', RankSK:'private',
      displayName:'Player', publicScore:123}]};
  }};
  const store = new DynamoScoreStorage(port, data.TableName);
  await store.assertRankingReady('game','board');
  assert.deepEqual(await store.top20('game','board'), [{rank:1, displayName:'Player', score:123}]);
  assert.deepEqual(observed,[1,20]);
  port.query = async () => {throw Object.assign(new Error('Missing index'), {name:'ResourceNotFoundException'});};
  await assert.rejects(store.assertRankingReady('game','board'), {code:'RANKING_UNAVAILABLE'});
});
