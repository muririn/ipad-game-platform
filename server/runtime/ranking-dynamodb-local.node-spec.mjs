import assert from 'node:assert/strict';
import process from 'node:process';
import test from 'node:test';
import { DynamoDBClient, CreateTableCommand, DeleteTableCommand } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { initialState, step } from '../../src/breakout-rules.ts';
import { runKey } from '../../ipad-f06-dynamo/keys.ts';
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
const request=async(method,rawPath,owner,payload)=>{
  const r=await route({version:'2.0',rawPath,headers:{origin:cfg.origin,...(payload===undefined?{}:{'content-type':'application/json'})},
    body:payload===undefined?undefined:JSON.stringify(payload),requestContext:{http:{method},authorizer:{jwt:{claims:{iss:cfg.issuer,client_id:cfg.clientId,token_use:'access',sub:owner,exp:Math.floor(Date.now()/1000)+600},scopes:[cfg.readScope,cfg.writeScope]}}}});
  assert.equal(r.headers['Cache-Control'],'no-store');
  return {status:r.statusCode,body:JSON.parse(r.body)};
};
const finishData=displayName=>{
  const s=initialState(42);
  while(s.status==='playing') step(s,0);
  return {score:s.score, body:{displayName,replay:{frames:s.frame,inputs:[]}}};
};
test('DynamoDB Local commits tied results, projects public rows, and replays without another transaction',async t=>{
  t.mock.method(Date,'now',()=>1800000000000);
  let created=false;
  try {
    await client.send(new CreateTableCommand({TableName:table,BillingMode:'PAY_PER_REQUEST',
      AttributeDefinitions:['PK','SK','RankPK','RankSK'].map(AttributeName=>({AttributeName,AttributeType:'S'})),
      KeySchema:[{AttributeName:'PK',KeyType:'HASH'},{AttributeName:'SK',KeyType:'RANGE'}],
      GlobalSecondaryIndexes:[{IndexName:GSI,KeySchema:[{AttributeName:'RankPK',KeyType:'HASH'},{AttributeName:'RankSK',KeyType:'RANGE'}],Projection:{ProjectionType:'INCLUDE',NonKeyAttributes:['displayName','publicScore']}}]}));
    created=true;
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
  } finally {
    try { if(created) await client.send(new DeleteTableCommand({TableName:table})); }
    finally { client.destroy(); }
  }
});
