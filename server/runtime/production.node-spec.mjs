import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { Readable } from 'node:stream';
import test from 'node:test';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { initialState, step } from '../../src/breakout-rules.ts';
import { createProductionHandler, readProductionConfig } from './production.ts';

const baseEnv = {
  APP_ORIGIN:'https://play.example.test', COGNITO_ISSUER:'https://cognito-idp.ap-northeast-1.amazonaws.com/ap-northeast-1_Aaa',
  COGNITO_CLIENT_ID:'AppClient', API_READ_SCOPE:'game/read', API_WRITE_SCOPE:'game/write',
  GAME_DATA_TABLE_NAME:'GameDataFixture',
};
const config = readProductionConfig({...baseEnv,SCORE_OWNER_MODE:'hmac-v1',SCORE_OWNER_KEY_HEX:'12'.repeat(32)});
const opaque = readProductionConfig({...baseEnv,SCORE_OWNER_MODE:'opaque-greenfield'});
const game = '/api/games/breakout';
const save = game + '/save';
const ok = (body = {}, statusCode = 200) => ({response: {statusCode,
  headers:{'content-type':'application/x-amz-json-1.0','x-amzn-requestid':'sdk-wire-test'},
  body:Readable.from([Buffer.from(JSON.stringify(body))]),
}});
const id = ({PK,SK}) => [PK.S,SK.S].join('|');
const clone = value => JSON.parse(JSON.stringify(value));

function fixture(override, options = {}) {
  const calls = [];
  const store = new Map();
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({
    region:'ap-northeast-1', endpoint:'http://127.0.0.1:9', maxAttempts:1,
    credentials:{accessKeyId:'synthetic-fixture',secretAccessKey:'synthetic-fixture'},
    requestHandler:{async handle(request,{abortSignal}) {
      assert.equal(request.hostname,'127.0.0.1');
      abortSignal.throwIfAborted();
      const op = request.headers['x-amz-target'].split('.').at(-1);
      const data = JSON.parse(typeof request.body === 'string' ? request.body : Buffer.from(request.body).toString('utf8'));
      calls.push({op,data});
      const overridden = override?.(op,data,abortSignal);
      if (overridden) return overridden;
      if (op === 'GetItem') {
        assert.equal(data.TableName,config.dataTable);
        assert.equal(data.ConsistentRead,true);
        return ok({Item:store.get(id(data.Key))});
      }
      if (op === 'PutItem') {
        assert.equal(data.TableName,config.dataTable);
        assert.equal(data.ConditionExpression,'attribute_not_exists(PK)');
        if (store.has(id(data.Item))) {
          return ok({__type:'com.amazonaws.dynamodb.v20120810#ConditionalCheckFailedException'},400);
        }
        store.set(id(data.Item),clone(data.Item));
        return ok();
      }
      if (op === 'TransactWriteItems') {
        for (const item of data.TransactItems) {
          assert(!item.Delete && !item.ConditionCheck,'runtime IAM allows guarded Put and Update, not Delete or ConditionCheck');
          const action = item.Put ?? item.Update;
          assert.equal(action.TableName,config.dataTable);
          assert(action.ConditionExpression);
          const old = store.get(id(action.Key ?? action.Item));
          if (action.ConditionExpression === 'attribute_not_exists(PK)' && old) {
            return ok({__type:'com.amazonaws.dynamodb.v20120810#TransactionCanceledException'},400);
          }
          if (action.ConditionExpression === '#rev = :prev') {
            if (old?.revision.N !== action.ExpressionAttributeValues[':prev'].N) {
              return ok({__type:'com.amazonaws.dynamodb.v20120810#TransactionCanceledException'},400);
            }
          }
        }
        for (const {Put,Update} of data.TransactItems) {
          if (Put) store.set(id(Put.Item),clone(Put.Item));
          else {
            const row = store.get(id(Update.Key));
            const values = Update.ExpressionAttributeValues;
            if (Update.UpdateExpression === 'SET bestScore = :best') {
              assert.deepEqual(row.RankSK,values[':old']);
              assert.deepEqual(row.bestScore,values[':best']);
            } else {
              assert.deepEqual(row.ownerDigest,values[':owner']);
              row.receiptDigest = values[':digest'];
              row.receiptScore = values[':score'];
            }
          }
        }
        return ok();
      }
      if (op === 'Query') {
        assert.equal(data.TableName,config.dataTable);
        assert.equal(data.IndexName,'ScoreRankingV1');
        assert.equal(data.ProjectionExpression,'displayName, publicScore');
        assert.equal(data.Limit,20);
        return ok({Items:[...store.values()]
          .filter(row => row.RankPK?.S === data.ExpressionAttributeValues[':board'].S)
          .sort((a,b) => a.RankSK.S.localeCompare(b.RankSK.S))
          .map(({displayName,publicScore}) => ({displayName,publicScore}))});
      }
      throw new Error('Unexpected SDK operation: ' + op);
    }},
  }));
  const {ownerConfig=config,...overrides} = options;
  const handle = createProductionHandler({...ownerConfig,...overrides},client);
  const call = async (method,rawPath,owner,input,scopes=[config.readScope,config.writeScope]) => {
    const result = await handle({version:'2.0',rawPath,
      headers:{origin:config.origin,...(input === undefined ? {} : {'content-type':'application/json'})},
      body:input === undefined ? undefined : JSON.stringify(input),
      requestContext:{http:{method},...(owner === null ? {} : {authorizer:{jwt:{
        claims:{iss:config.issuer,client_id:config.clientId,token_use:'access',sub:owner,exp:Math.floor(Date.now()/1000)+600},
        scopes,
      }}})},
    });
    assert.equal(result.headers['Cache-Control'],'no-store');
    return {status:result.statusCode,body:JSON.parse(result.body)};
  };
  return {call,calls,store};
}

const alice='00000000-0000-0000-0000-000000000001';
const bob='00000000-0000-0000-0000-000000000002';
function finishBody(seed, displayName=' Player ') {
  const playing = initialState(seed);
  while (playing.status === 'playing') step(playing,0);
  return {score:playing.score,body:{replay:{frames:playing.frame,inputs:[]},displayName}};
}

test('production handler uses real SDK serialization for private saves, conflict, and projected ranking', async () => {
  const {call,calls,store} = fixture();
  assert.deepEqual(await call('GET',save,null),{status:401,body:{code:'UNAUTHORIZED'}});
  assert.equal(calls.length,0);

  const payload = {wave:7, note:'保存'};
  assert.deepEqual(await call('PUT',save,alice,{expectedRevision:0,requestId:'write001',payload}),
    {status:200,body:{revision:1,payload}});
  assert.deepEqual(await call('GET',save,bob),{status:200,body:null});
  assert.deepEqual(await call('GET',save,alice),{status:200,body:{revision:1,payload}});
  assert.deepEqual(await call('PUT',save,alice,{expectedRevision:0,requestId:'write002',payload:null}),
    {status:409,body:{code:'CONFLICT'}});
  assert.equal([...store.values()].filter(row => row.PK.S.startsWith('SAVE#')).length,2);
  assert([...store.values()].filter(row => row.PK.S.startsWith('SAVE#')).every(row => !row.RankPK));

  const start = await call('POST',game+'/runs',alice);
  assert.equal(start.status,201);
  assert.equal(start.body.rulesVersion,'breakout-v1');
  const {score,body} = finishBody(start.body.seed);
  const finish = '/api/runs/'+start.body.runId+'/finish';
  const issued = [...store.values()].find(row => row.SK.S === 'RUN');
  assert.match(issued.ownerDigest.S,/^[0-9a-f]{64}$/);
  assert(!JSON.stringify(issued).includes(alice));
  assert.deepEqual(await call('POST',finish,bob,body),{status:404,body:{code:'RUN_NOT_FOUND'}});
  assert.deepEqual(await call('POST',finish,alice,{...body,replay:{frames:1,inputs:[]}}),
    {status:422,body:{code:'INVALID_REPLAY'}});
  assert.deepEqual(await call('POST',finish,alice,body),{status:200,body:{score}});
  const before = calls.filter(call => call.op === 'TransactWriteItems').length;
  assert.deepEqual(await call('POST',finish,alice,body),{status:200,body:{score}});
  assert.equal(calls.filter(call => call.op === 'TransactWriteItems').length,before);
  assert.deepEqual(await call('GET',game+'/ranking',bob),{status:200,body:[{rank:1,displayName:'Player',score}]});
});

test('IAM-compatible nonimprovement still commits a receipt without changing rank', async () => {
  const {call,calls,store} = fixture();
  const first = (await call('POST',game+'/runs',alice)).body;
  assert.equal((await call('POST','/api/runs/'+first.runId+'/finish',alice,finishBody(first.seed).body)).status,200);
  // Preload an existing higher owner best as an in-process storage fact.
  const rank = [...store.values()].find(row => row.RankPK);
  rank.structuralMarker = {S:'keep'};
  rank.bestScore = rank.publicScore = {N:'9000'};
  const snapshot = clone(rank);
  const second = (await call('POST',game+'/runs',alice)).body;
  const {score,body} = finishBody(second.seed,'Other name');
  assert.deepEqual(await call('POST','/api/runs/'+second.runId+'/finish',alice,body),{status:200,body:{score}});
  assert.deepEqual([...store.values()].find(row => row.RankPK),snapshot);
  const tx = calls.filter(call => call.op === 'TransactWriteItems').at(-1).data.TransactItems;
  assert.deepEqual(tx[2].Update.ExpressionAttributeValues[':best'],{N:'9000'});
});

test('scope deadline aborts SDK transport without mutating the warm client', async () => {
  let enter;
  let cancelled;
  const transportReady = new Promise(resolve => {enter=resolve});
  const aborted = new Promise(resolve => {cancelled=resolve});
  const {call} = fixture((op,_data,signal) => {
    assert.equal(op,'GetItem');
    enter();
    return new Promise((_,reject) => signal.addEventListener('abort',() => {
      cancelled();
      reject(signal.reason);
    },{once:true}));
  },{deadlineMs:80});
  const pending = call('GET',save,alice);
  await transportReady;
  assert.deepEqual(await pending,{status:504,body:{code:'TIMEOUT'}});
  await aborted;
});

test('misconfiguration is rejected without echoing the environment secret', () => {
  const sentinel = 'secret-offline-fixture';
  assert.throws(() => createProductionHandler({...config,scoreOwnerKeyHex:sentinel},null),
    {message:'Invalid score owner mode configuration'});
});

test('opaque greenfield E2E uses only verified owners and respects read/write scopes', async () => {
  const {call,calls,store} = fixture(undefined,{ownerConfig:opaque});
  assert.deepEqual(await call('POST',game+'/runs',null),{status:401,body:{code:'UNAUTHORIZED'}});
  assert.deepEqual(await call('POST',game+'/runs',alice,undefined,[opaque.readScope]),
    {status:403,body:{code:'INSUFFICIENT_SCOPE'}});
  assert.deepEqual(await call('POST',game+'/runs',alice,{ownerId:bob}),
    {status:400,body:{code:'UNEXPECTED_BODY'}});
  assert.equal(calls.length,0);

  const payload={stage:4};
  assert.deepEqual(await call('PUT',save,alice,{expectedRevision:0,requestId:'opaque01',payload},[opaque.writeScope]),
    {status:200,body:{revision:1,payload}});
  assert.deepEqual(await call('GET',save,bob,undefined,[opaque.readScope]),{status:200,body:null});
  assert.deepEqual(await call('GET',save,alice,undefined,[opaque.readScope]),{status:200,body:{revision:1,payload}});
  assert.deepEqual(await call('GET',game+'/ranking',alice,undefined,[opaque.writeScope]),
    {status:403,body:{code:'INSUFFICIENT_SCOPE'}});
  const callsBeforeRanking=calls.length;
  assert.deepEqual(await call('GET',game+'/ranking',alice),{status:200,body:[]});
  assert.deepEqual(calls.slice(callsBeforeRanking).map(c=>c.op),['Query']);
  const directory = () => [...store.values()].filter(row => row.SK.S==='OWNER_MAP_V1');
  assert.equal(directory().length,0);

  const first = await call('POST',game+'/runs',alice,undefined,[opaque.writeScope]);
  assert.equal(first.status,201);
  const second = await call('POST',game+'/runs',alice);
  assert.equal(second.status,201);
  assert.equal(directory().length,1);
  const [aliceMap] = directory();
  const issued = () => [...store.values()].filter(row => row.SK.S==='RUN');
  assert(issued().every(row => row.ownerDigest.S === aliceMap.opaqueId.S));
  const {score,body} = finishBody(first.body.seed,'Alice');
  const finish='/api/runs/'+first.body.runId+'/finish';
  const missing={status:404,body:{code:'RUN_NOT_FOUND'}};
  assert.deepEqual(await call('POST',finish,bob,body),missing);
  assert.equal(directory().length,1,'a finish may not create an owner mapping');
  const bobRun=await call('POST',game+'/runs',bob);
  assert.equal(bobRun.status,201);
  assert.equal(directory().length,2);
  assert.notEqual(issued().find(row=>row.PK.S==='SCORE#RUN#'+bobRun.body.runId).ownerDigest.S,aliceMap.opaqueId.S);
  assert.deepEqual(await call('POST',finish,bob,body),missing);
  assert.deepEqual(await call('POST',finish,alice,body),{status:200,body:{score}});
  assert.deepEqual(await call('POST',finish,alice,body),{status:200,body:{score}});
  const publicRank=await call('GET',game+'/ranking',bob);
  assert.deepEqual(publicRank,{status:200,body:[{rank:1,score,displayName:'Alice'}]});
  assert(!JSON.stringify(publicRank).includes(aliceMap.opaqueId.S));
  const mappings=directory();
  assert(mappings.every(row=>Object.keys(row).sort().join() === 'PK,SK,opaqueId'));
  assert(mappings.every(row=>!JSON.stringify(row).includes(alice) && !JSON.stringify(row).includes(bob)));
  assert(calls.filter(c=>c.data.Item?.SK?.S==='OWNER_MAP_V1').every(c=>
    c.op==='PutItem' && c.data.ConditionExpression==='attribute_not_exists(PK)'));
});

test('unknown, legacy-secret-mixed, implicit and unimplemented modes fail closed', () => {
  const modeError = {message:'Invalid score owner mode configuration'};
  const hmacOnly='34'.repeat(32);
  for (const env of [
    baseEnv,
    {...baseEnv, SCORE_OWNER_KEY_HEX:hmacOnly},
    {...baseEnv, SCORE_OWNER_MODE:'opaque'},
    {...baseEnv, SCORE_OWNER_MODE:'opaque-greenfield', SCORE_OWNER_KEY_HEX:''},
    {...baseEnv, SCORE_OWNER_MODE:'opaque-greenfield', SCORE_OWNER_KEY_HEX:hmacOnly},
    {...baseEnv, SCORE_OWNER_MODE:'opaque-greenfield', SCORE_OWNER_SECRET_ARN:''},
    {...baseEnv, SCORE_OWNER_MODE:'hmac-reference', SCORE_OWNER_SECRET_ARN:'not-a-real-reference'},
    {...baseEnv, SCORE_OWNER_MODE:'hmac-v1'},
    {...baseEnv, SCORE_OWNER_MODE:'hmac-v1', SCORE_OWNER_KEY_HEX:'0'.repeat(64)},
  ]) assert.throws(()=>readProductionConfig(env),modeError);
  assert.throws(()=>createProductionHandler({...opaque,scoreOwnerKeyHex:undefined},null),modeError);
  assert.equal(config.scoreOwnerMode,'hmac-v1');
  assert.equal(opaque.scoreOwnerMode,'opaque-greenfield');
  assert.equal(Object.hasOwn(opaque,'scoreOwnerKeyHex'),false);
});
