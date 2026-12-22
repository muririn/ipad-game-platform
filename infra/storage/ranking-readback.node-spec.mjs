import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rankingReadback} from './ranking-readback.mjs';

const keys = (pk, sk) => [{AttributeName:pk,KeyType:'HASH'},{AttributeName:sk,KeyType:'RANGE'}];
const scope = {name:'ipad-game-data',arn:'arn:aws:dynamodb:ap-northeast-1:000000000000:table/ipad-game-data'};
const definition = {
  IndexName:'ScoreRankingV1', KeySchema:keys('RankPK','RankSK'),
  Projection:{ProjectionType:'INCLUDE', NonKeyAttributes:['displayName','publicScore']},
  OnDemandThroughput:{MaxReadRequestUnits:20, MaxWriteRequestUnits:20},
};
function scenario(){
  const expected={...definition, Projection:{...definition.Projection, NonKeyAttributes:[...definition.Projection.NonKeyAttributes]}};
  const props={TableName:scope.name, KeySchema:keys('PK','SK'), GlobalSecondaryIndexes:[expected]};
  const template={Resources:{Data:{Type:'AWS::DynamoDB::Table',DeletionPolicy:'Retain',UpdateReplacePolicy:'Retain',Properties:props}}};
  const index={...definition, Projection:{...definition.Projection, NonKeyAttributes:[...definition.Projection.NonKeyAttributes]},IndexArn:scope.arn+'/index/ScoreRankingV1',IndexStatus:'ACTIVE'};
  const table={TableName:scope.name,TableArn:scope.arn,TableStatus:'ACTIVE',KeySchema:props.KeySchema,GlobalSecondaryIndexes:[index]};
  return {run:()=>rankingReadback({Table:table},scope,template),index,table,expected};
}
test('active readback identifies the expected additive public shape, not release authority',()=>{
  const {run,index}=scenario();
  index.Projection.NonKeyAttributes.reverse(); // order is immaterial
  assert.deepEqual(run(), {status:'SHAPE_AND_ACTIVE_READBACK_ONLY', reason:'IAM_BILLING_QUERY_AND_PROPAGATION_UNPROVEN'});
});
test('pending, not found and active-with-backfill are separate HOLD diagnostics',()=>{
  const {run,index,table}=scenario();
  index.IndexStatus='CREATING';
  assert.equal(run().reason,'INDEX_NOT_ACTIVE');
  index.IndexStatus='ACTIVE';index.Backfilling=true;
  assert.equal(run().reason,'INDEX_NOT_ACTIVE');
  delete table.GlobalSecondaryIndexes;
  assert.equal(run().reason,'INDEX_NOT_OBSERVED');
});
test('rejects other table or index, unexpected base keys, broader projection and ignored ceilings',()=>{
  for(const [edit,why] of [
    [({table})=>{table.TableArn+='-other';},'TABLE_IDENTITY'],
    [({index})=>{index.IndexArn+='-other';},'INDEX_IDENTITY'],
    [({table,index})=>{table.GlobalSecondaryIndexes.push(index);},'INDEX_IDENTITY'],
    [({table})=>{table.KeySchema=keys('NewPK','SK');},'TABLE_KEYS'],
    [({index})=>{index.Projection.ProjectionType='ALL';},'INDEX_SHAPE'],
    [({index})=>{delete index.OnDemandThroughput;},'INDEX_CEILINGS'],
  ]) {
    const s=scenario();edit(s);assert.equal(s.run().reason,why);
  }
});

test('rejects broader projection even when the deployed index and template agree',()=>{
  for(const Projection of [
    {ProjectionType:'INCLUDE',NonKeyAttributes:['displayName','publicScore','ownerDigest']},
    {ProjectionType:'ALL',NonKeyAttributes:['displayName','publicScore']},
  ]){
    const {run,index,expected}=scenario();
    index.Projection={...Projection, NonKeyAttributes:[...Projection.NonKeyAttributes]};
    expected.Projection={...Projection, NonKeyAttributes:[...Projection.NonKeyAttributes]};
    assert.equal(run().reason,'INDEX_SHAPE');
  }
});
