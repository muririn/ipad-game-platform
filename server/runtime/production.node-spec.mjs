import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { Readable } from 'node:stream';
import test from 'node:test';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { initialState, step } from '../../src/breakout-rules.ts';
import { createProductionHandler, readProductionConfig } from './production.ts';

const config = readProductionConfig({
  APP_ORIGIN:'https://play.example.test', COGNITO_ISSUER:'https://cognito-idp.ap-northeast-1.amazonaws.com/ap-northeast-1_Aaa',
  COGNITO_CLIENT_ID:'AppClient', API_READ_SCOPE:'game/read', API_WRITE_SCOPE:'game/write',
  GAME_DATA_TABLE_NAME:'GameDataFixture', SCORE_OWNER_KEY_HEX:'12'.repeat(32),
});
const game = '/api/games/breakout';
const save = game + '/save';
const ok = (body = {}, statusCode = 200) => ({response: {statusCode,
  headers:{'content-type':'application/x-amz-json-1.0','x-amzn-requestid':'sdk-wire-test'},
  body:Readable.from([Buffer.from(JSON.stringify(body))]),
}});
const id = ({PK,SK}) => [PK.S,SK.S].join('|');
const clone = value => JSON.parse(JSON.stringify(value));

function fixture(override, options = {}, resolveScoreOwner, runtimeConfig = config, store = new Map()) {
  const calls = [];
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
  const handle = createProductionHandler({...runtimeConfig,...options},client,resolveScoreOwner);
  const call = async (method,rawPath,owner,input) => {
    const result = await handle({version:'2.0',rawPath,
      headers:{origin:config.origin,...(input === undefined ? {} : {'content-type':'application/json'})},
      body:input === undefined ? undefined : JSON.stringify(input),
      requestContext:{http:{method},...(owner === null ? {} : {authorizer:{jwt:{
        claims:{iss:config.issuer,client_id:config.clientId,token_use:'access',sub:owner,exp:Math.floor(Date.now()/1000)+600},
        scopes:[config.readScope,config.writeScope],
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
    {message:'Invalid production storage configuration'});
});


test('injectable owner directory isolates scores without activating a different live mode', async () => {
  const seen = [];
  const {call,calls,store} = fixture(undefined,{},async (owner,signal,create) => {
    signal.throwIfAborted();
    seen.push([owner,create]);
    return owner === alice ? 'd'.repeat(64) : null;
  });
  const start = await call('POST',game+'/runs',alice);
  assert.equal(start.status,201);
  assert.equal([...store.values()].find(row => row.SK.S === 'RUN').ownerDigest.S,'d'.repeat(64));
  const {score,body} = finishBody(start.body.seed);
  const finish = '/api/runs/'+start.body.runId+'/finish';
  const before = calls.length;
  assert.deepEqual(await call('POST',finish,bob,body),{status:404,body:{code:'RUN_NOT_FOUND'}});
  assert.equal(calls.length,before);
  assert.deepEqual(await call('POST',finish,alice,body),{status:200,body:{score}});
  assert.deepEqual(await call('GET',game+'/ranking',bob),{status:200,body:[{rank:1,displayName:'Player',score}]});
  assert.deepEqual(seen,[[alice,true],[bob,false],[alice,false]]);
});


test('opaque runtime resolves stored identity only at authenticated score boundaries', async () => {
  const {scoreOwnerKeyHex: legacyKey, ...http} = config;
  assert.match(legacyKey,/^[0-9a-f]{64}$/);
  const {call,calls,store} = fixture(undefined,{},undefined,{...http,scoreOwnerMode:'opaque-greenfield'});
  assert.equal(calls.length,0);
  assert.equal((await call('POST',game+'/runs',null)).status,401);
  assert.equal(calls.length,0);
  const {status,body:run} = await call('POST',game+'/runs',alice);
  assert.equal(status,201);
  const mapping = [...store.values()].find(row=>row.SK.S==='OWNER_MAP_V1');
  assert.match(mapping.opaqueId.S,/^[0-9a-f]{64}$/);
  assert.equal([...store.values()].find(row=>row.SK.S==='RUN').ownerDigest.S,mapping.opaqueId.S);
  const finish = '/api/runs/'+run.runId+'/finish';
  const {body,score} = finishBody(run.seed);
  const begin = calls.length;
  assert.deepEqual(await call('POST',finish,bob,body),{status:404,body:{code:'RUN_NOT_FOUND'}});
  assert.deepEqual(calls.slice(begin).map(x=>x.op),['GetItem']);
  assert.deepEqual(await call('POST',finish,alice,body),{status:200,body:{score}});
  assert.equal((await call('POST',game+'/runs',alice)).status,201);
  assert.equal([...store.values()].filter(row=>row.SK.S==='OWNER_MAP_V1').length,1);
});

test('opaque config forbids secret, mixed, unknown or silently switched identity modes', () => {
  const secret = '12'.repeat(32);
  const opaque = readProductionConfig({SCORE_OWNER_MODE:'opaque-greenfield'});
  assert.equal(opaque.scoreOwnerMode,'opaque-greenfield');
  assert.equal(Object.hasOwn(opaque,'scoreOwnerKeyHex'),false);
  assert.equal(readProductionConfig({SCORE_OWNER_KEY_HEX:secret}).scoreOwnerMode,'hmac-v1');
  for (const env of [
    {SCORE_OWNER_MODE:'opaque-greenfield',SCORE_OWNER_KEY_HEX:''},
    {SCORE_OWNER_MODE:'opaque-greenfield',SCORE_OWNER_KEY_HEX:secret},
    {SCORE_OWNER_MODE:'hmac-reference',SCORE_OWNER_KEY_HEX:secret},
    {SCORE_OWNER_MODE:'unknown',SCORE_OWNER_KEY_HEX:secret},
    {SCORE_OWNER_MODE:'opaque-greenfield',SCORE_OWNER_SECRET_ARN:'synthetic'},
    {},
  ]) assert.throws(()=>readProductionConfig(env),{message:'Invalid production score owner configuration'});
});

test('opaque production release keeps saved games separate even with identical request IDs', async () => {
  const {scoreOwnerKeyHex: legacyKey, ...http} = config;
  assert.match(legacyKey, /^[0-9a-f]{64}$/);
  const {call, calls} = fixture(undefined, {}, undefined, {...http, scoreOwnerMode:'opaque-greenfield'});
  const command = {expectedRevision:0, requestId:'identical-save-id', payload:{checkpoint:'alice'}};

  assert.deepEqual(await call('PUT', save, null, command), {status:401, body:{code:'UNAUTHORIZED'}});
  assert.equal(calls.length, 0);
  assert.deepEqual(await call('PUT', save, alice, command), {status:200, body:{revision:1, payload:command.payload}});

  // The route is shared by all players; the signed-in account selects the record.
  assert.deepEqual(await call('GET', save, bob), {status:200, body:null});
  const bobPayload = {checkpoint:'bob'};
  assert.deepEqual(await call('PUT', save, bob, {...command, payload:bobPayload}), {status:200, body:{revision:1, payload:bobPayload}});
  assert.deepEqual(await call('GET', save, alice), {status:200, body:{revision:1, payload:command.payload}});
  assert.deepEqual(await call('GET', save, bob), {status:200, body:{revision:1, payload:bobPayload}});

  const beforeAnonymousRead = calls.length;
  assert.deepEqual(await call('GET', save, null), {status:401, body:{code:'UNAUTHORIZED'}});
  assert.equal(calls.length, beforeAnonymousRead);
});

test('fresh runtime restores the latest save after replaying an old receipt', async () => {
  const first = fixture();
  const one = {expectedRevision: 0, requestId: 'restore001', payload: {checkpoint: 'first'}};
  const two = {expectedRevision: 1, requestId: 'restore002', payload: {checkpoint: 'latest'}};
  assert.deepEqual(await first.call('PUT', save, alice, one), {status: 200, body: {revision: 1, payload: one.payload}});
  assert.deepEqual(await first.call('PUT', save, alice, two), {status: 200, body: {revision: 2, payload: two.payload}});

  // Only persistent mock storage is shared; the second handler is independent.
  const fresh = fixture(undefined, {}, undefined, config, first.store);
  const snapshot = clone([...first.store]);
  assert.deepEqual(await fresh.call('PUT', save, alice, one), {status: 200, body: {revision: 1, payload: one.payload}});
  assert.deepEqual([...first.store], snapshot);
  const beforeRead = fresh.calls.length;
  assert.deepEqual(await fresh.call('GET', save, alice), {status: 200, body: {revision: 2, payload: two.payload}});
  assert.deepEqual(await fresh.call('GET', save, bob), {status: 200, body: null});
  assert.deepEqual(fresh.calls.slice(beforeRead).map(({op}) => op), ['GetItem', 'GetItem']);
});

test('equal scores at the same time rank by confirmed finish order and replay does not reorder', async t => {
  t.mock.method(Date, 'now', () => 1800000000000);
  const {call,store} = fixture();
  const a = await call('POST',game+'/runs',alice);
  const b = await call('POST',game+'/runs',bob);
  assert.equal(a.status,201);
  assert.equal(b.status,201);
  const runs = [...store.values()].filter(row => row.SK.S === 'RUN');
  assert.equal(runs.length,2);
  // Pin only the mock store's generated seed; do not alter score or ranking rows.
  for (const run of runs) run.seed = {N:'42'};
  const first = finishBody(42,'Beta');
  const second = finishBody(42,'Alpha');
  const finish = (run,owner,body) => call('POST','/api/runs/'+run.body.runId+'/finish',owner,body);
  const expectedFinish = {status:200,body:{score:first.score}};
  assert.deepEqual(await finish(b,bob,first.body),expectedFinish);
  assert.deepEqual(await finish(a,alice,second.body),expectedFinish);
  const read = () => call('GET',game+'/ranking',alice);
  const expected = {status:200,body:[
    {rank:1,displayName:'Beta',score:first.score},
    {rank:2,displayName:'Alpha',score:first.score},
  ]};
  assert.deepEqual(await read(),expected);
  assert.deepEqual(await finish(a,alice,second.body),expectedFinish);
  assert.deepEqual(await finish(b,bob,first.body),expectedFinish);
  assert.deepEqual(await read(),expected);
});
