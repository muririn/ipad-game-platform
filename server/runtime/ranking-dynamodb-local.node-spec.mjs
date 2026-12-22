import assert from 'node:assert/strict';
import process from 'node:process';
import test from 'node:test';
import { DynamoDBClient, CreateTableCommand, DeleteTableCommand } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { initialState, step } from '../../src/breakout-rules.ts';
import { gameKey, nextSequence, ownerKey, runKey } from '../../ipad-f06-dynamo/keys.ts';
import { createProductionHandler, readProductionConfig } from './production.ts';

const a='00000000-0000-0000-0000-000000000001', b='00000000-0000-0000-0000-000000000002';
const game='/api/games/breakout';
const rawPort=process.env.DDB_LOCAL_PORT;
assert.match(rawPort??'', /^[1-9][0-9]{0,4}$/);
const port=Number(rawPort);
assert(port>=1024&&port<=65535,'use a local unprivileged fixture port');
const endpoint='http://127.0.0.1:'+port;
const table='GameDataFixture'+process.pid;
const GSI='ScoreRankingV1';
const client=new DynamoDBClient({endpoint,region:'ap-northeast-1',maxAttempts:1,
  credentials:{accessKeyId:'DUMMYIDEXAMPLE',secretAccessKey:'DUMMYKEYEXAMPLE'}});
client.middlewareStack.add((next)=>async args=>{
  const req=args.request;
  assert.equal(req.hostname,'127.0.0.1');
  assert.equal(req.port,port);
  assert.equal(req.protocol,'http:');
  const out=await next(args);
  const status=out.response?.statusCode;
  assert(!(status>=300&&status<400),'unexpected redirect from local fixture');
  return out;
},{step:'finalizeRequest',name:'strictFixtureLoopback'});
const db=DynamoDBDocumentClient.from(client), calls=[];
db.middlewareStack.add((next,context)=>args=>{
  const {commandName}=context;
  assert.notEqual(commandName,'ScanCommand');
  calls.push([commandName, args.input]);
  return next(args);
},{step:'initialize',name:'recordFixtureOperations'});
const cfg=readProductionConfig({APP_ORIGIN:'https://play.example.test',COGNITO_ISSUER:'https://cognito-idp.ap-northeast-1.amazonaws.com/ap-northeast-1_Aaa',COGNITO_CLIENT_ID:'AppClient',API_READ_SCOPE:'game/read',API_WRITE_SCOPE:'game/write',GAME_DATA_TABLE_NAME:table,SCORE_OWNER_KEY_HEX:'12'.repeat(32)});
const route=createProductionHandler(cfg,db);
const request=async(method,rawPath,owner,payload,activeRoute=route)=>{
  const r=await activeRoute({version:'2.0',rawPath,headers:{origin:cfg.origin,...(payload===undefined?{}:{'content-type':'application/json'})},
    body:payload===undefined?undefined:JSON.stringify(payload),requestContext:{http:{method},authorizer:{jwt:{claims:{iss:cfg.issuer,client_id:cfg.clientId,token_use:'access',sub:owner,exp:Math.floor(Date.now()/1000)+600},scopes:[cfg.readScope,cfg.writeScope]}}}});
  assert.equal(r.headers['Cache-Control'],'no-store');
  return {status:r.statusCode,body:JSON.parse(r.body)};
};
const finishData=displayName=>{
  const s=initialState(42);
  while(s.status==='playing') step(s,0);
  return {score:s.score, body:{displayName,replay:{frames:s.frame,inputs:[]}}};
};
let created=false;
test.before(async()=>{
    await client.send(new CreateTableCommand({TableName:table,BillingMode:'PAY_PER_REQUEST',
      AttributeDefinitions:['PK','SK','RankPK','RankSK'].map(AttributeName=>({AttributeName,AttributeType:'S'})),
      KeySchema:[{AttributeName:'PK',KeyType:'HASH'},{AttributeName:'SK',KeyType:'RANGE'}],
      GlobalSecondaryIndexes:[{IndexName:GSI,KeySchema:[{AttributeName:'RankPK',KeyType:'HASH'},{AttributeName:'RankSK',KeyType:'RANGE'}],Projection:{ProjectionType:'INCLUDE',NonKeyAttributes:['displayName','publicScore']}}]}));
  created=true;
});
test.after(async()=>{
  try { if(created) await client.send(new DeleteTableCommand({TableName:table})); }
  finally { client.destroy(); }
});
test('DynamoDB Local commits tied results, projects public rows, and replays without another transaction',async t=>{
  t.mock.method(Date,'now',()=>1800000000000);
    const r1=await request('POST',game+'/runs',a),r2=await request('POST',game+'/runs',b);
    assert.equal(r1.status,201); assert.equal(r2.status,201);
    for(const run of [r1.body,r2.body]) await db.send(new UpdateCommand({TableName:table,Key:runKey(run.runId),ConditionExpression:'attribute_exists(PK)',UpdateExpression:'SET #seed = :seed',ExpressionAttributeNames:{'#seed':'seed'},ExpressionAttributeValues:{':seed':42}}));
    const beta=finishData('Beta'), alpha=finishData('Alpha');
    const finish=(r,owner,p)=>request('POST','/api/runs/'+r.body.runId+'/finish',owner,p);
    const score={status:200,body:{score:beta.score}};
    assert.deepEqual(await finish(r2,b,beta.body),score);
    assert.deepEqual(await finish(r1,a,alpha.body),score);
    const ranks={status:200,body:[{rank:1,displayName:'Beta',score:beta.score},{rank:2,displayName:'Alpha',score:alpha.score}]};
    assert.deepEqual(await request('GET',game+'/ranking',a),ranks);
    const tx=()=>calls.filter(([name])=>name==='TransactWriteItemsCommand').length;
    const recorded=tx(); assert.equal(recorded,2,calls.map(([name])=>name).join(','));
    assert.deepEqual(await finish(r1,a,alpha.body),score);
    assert.deepEqual(await finish(r2,b,beta.body),score);
    assert.equal(tx(),recorded);
    assert.deepEqual(await request('GET',game+'/ranking',a),ranks);
    const queries=calls.filter(([name])=>name==='QueryCommand');
    assert.equal(queries.length,2);
    assert(queries.every(([,input])=>input.IndexName===GSI && input.ProjectionExpression==='displayName, publicScore' && input.Limit===20));

    // A separate run with the same points is not a replay or a new personal best.
    const readScore=async Key=>(await db.send(new GetCommand({TableName:table,Key,ConsistentRead:true}))).Item;
    const originalRun=await readScore(runKey(r2.body.runId));
    const PK=gameKey(originalRun.gameId,originalRun.boardId);
    const key={PK,SK:ownerKey(originalRun.ownerDigest)}, meta={PK,SK:'META'};
    const originalOwner=await readScore(key), priorMeta=await readScore(meta);
    assert.equal(originalOwner.displayName,'Beta');
    assert.equal(originalOwner.bestScore,beta.score);
    assert.equal(originalOwner.publicScore,beta.score);
    const tied=await request('POST',game+'/runs',b);
    assert.equal(tied.status,201);
    assert.notEqual(tied.body.runId,r2.body.runId);
    await db.send(new UpdateCommand({TableName:table,Key:runKey(tied.body.runId),
      ConditionExpression:'attribute_exists(PK)',UpdateExpression:'SET #seed = :seed',
      ExpressionAttributeNames:{'#seed':'seed'},ExpressionAttributeValues:{':seed':42}}));
    const replacement=finishData('Replacement');
    assert.equal(replacement.score,beta.score);
    const beforeTie=tx();
    assert.deepEqual(await finish(tied,b,replacement.body),score);
    assert.equal(tx(),beforeTie+1);
    const receipt=await readScore(runKey(tied.body.runId)), updatedMeta=await readScore(meta);
    assert.equal(receipt.receiptScore,beta.score);
    assert.match(receipt.receiptDigest,/^[a-f0-9]{64}$/);
    assert.equal(updatedMeta.seqNum,nextSequence(priorMeta.seqNum));
    assert.deepEqual(await readScore(key),originalOwner);
    assert.deepEqual(await request('GET',game+'/ranking',a),ranks);

    assert.deepEqual(await finish(tied,b,replacement.body),score);
    assert.equal(tx(),beforeTie+1);
    assert.deepEqual(await readScore(runKey(tied.body.runId)),receipt);
    assert.deepEqual(await readScore(meta),updatedMeta);
    assert.deepEqual(await readScore(key),originalOwner);
    assert.deepEqual(await request('GET',game+'/ranking',a),ranks);
});

test('DynamoDB Local keeps private saves and receipts atomic across stale writes and replay',async()=>{
  const save=game+'/save';
  const one={expectedRevision:0,requestId:'local-save-0001',payload:{checkpoint:'first'}};
  const two={expectedRevision:1,requestId:'local-save-0002',payload:{checkpoint:'latest'}};
  const stale={expectedRevision:1,requestId:'local-stale-001',payload:{checkpoint:'must-not-win'}};
  const other={...one,payload:{checkpoint:'second-user'}};
  const success=(revision,payload)=>({status:200,body:{revision,payload}});
  assert.deepEqual(await request('PUT',save,a,one),success(1,one.payload));
  assert.deepEqual(await request('GET',save,b),{status:200,body:null});
  assert.deepEqual(await request('PUT',save,b,other),success(1,other.payload));
  assert.deepEqual(await request('PUT',save,a,two),success(2,two.payload));
  const read=async(owner,SK)=>(await db.send(new GetCommand({TableName:table,Key:{PK:'SAVE#'+owner+'#GAME#breakout',SK},ConsistentRead:true}))).Item;
  const originalAck=await read(a,'ACK#'+one.requestId);
  assert.equal(originalAck?.revision,1);
  assert.equal((await read(b,'ACK#'+one.requestId))?.revision,1);
  assert.deepEqual(await request('PUT',save,a,stale),{status:409,body:{code:'CONFLICT'}});
  assert.equal(await read(a,'ACK#'+stale.requestId),undefined);
  const fresh=createProductionHandler(cfg,db);
  assert.deepEqual(await request('PUT',save,a,one,fresh),success(1,one.payload));
  assert.deepEqual(await request('PUT',save,a,{...one,payload:{checkpoint:'changed'}},fresh),{status:409,body:{code:'IDEMPOTENCY_MISMATCH'}});
  assert.deepEqual(await read(a,'ACK#'+one.requestId),originalAck);
  assert.deepEqual(await request('GET',save,a,undefined,fresh),success(2,two.payload));
  assert.deepEqual(await request('GET',save,b,undefined,fresh),success(1,other.payload));
  assert.equal((await read(a,'CURRENT'))?.revision,2);
  assert.equal((await read(b,'CURRENT'))?.revision,1);
});
