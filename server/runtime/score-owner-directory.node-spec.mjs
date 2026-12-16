import assert from 'node:assert/strict';
/* global AbortController */
import test from 'node:test';
import { DynamoScoreStorage } from '../../ipad-f06-dynamo/storage.ts';
import { ScoreOwnerDirectory } from './score-owner-directory.ts';

const issuer='https://cognito-idp.ap-northeast-1.amazonaws.com/ap-northeast-1_Example';
const table='GameDataFixture';
const alice='test-owner-1', bob='test-owner-2';
const signal = new AbortController().signal;
const failure = name => Object.assign(new Error('not public'), {name});
function fixture({putAcknowledgementFailure, hideResult, getBarrier} = {}) {
  const items = new Map();
  const calls = [];
  const id = ({PK,SK}) => PK + '/' + SK;
  const client = {
    async get(input, signal) {
      signal.throwIfAborted();
      assert.equal(input.TableName,table);
      assert.equal(input.ConsistentRead,true);
      calls.push({kind:'get',input});
      const Item=items.get(id(input.Key));
      if (getBarrier) await getBarrier();
      return Item === undefined ? {} : {Item};
    },
    async put(input, signal) {
      signal.throwIfAborted();
      assert.equal(input.TableName,table);
      assert.equal(input.ConditionExpression,'attribute_not_exists(PK)');
      calls.push({kind:'put',input});
      if (items.has(id(input.Item))) throw failure('ConditionalCheckFailedException');
      if (!hideResult) items.set(id(input.Item),input.Item);
      if (putAcknowledgementFailure) throw failure(putAcknowledgementFailure);
    },
    async transactWrite() { assert.fail('must not commit a foreign run'); },
  };
  return {items,calls,client, directory:new ScoreOwnerDirectory(client,table,issuer)};
}

test('read-only missing lookup makes no ID, start pins a random opaque ID, later start is read only', async () => {
  const {directory,items,calls} = fixture();
  assert.equal(await directory.lookup(alice,signal),null);
  assert.equal(calls.length,1);
  const a = await directory.getOrCreate(alice,signal);
  assert.match(a,/^[0-9a-f]{64}$/);
  assert.equal(await directory.getOrCreate(alice,signal),a);
  assert.equal(await directory.lookup(alice,signal),a);
  const b = await directory.getOrCreate(bob,signal);
  assert.notEqual(a,b);
  assert.equal(calls.filter(call => call.kind==='put').length,2);
  for (const row of items.values()) {
    assert.deepEqual(Object.keys(row).sort(),['PK','SK','opaqueId']);
    assert(!JSON.stringify(row).includes(alice));
    assert(!JSON.stringify(row).includes(bob));
  }
});

test('concurrent first plays produce two candidates but select a single durable ID', async () => {
  let enter;
  const twoGets=new Promise(resolve=>{enter=resolve});
  let gets=0;
  const {directory,items,calls}=fixture({getBarrier:async()=>{
    if (++gets===2) enter();
    await twoGets;
  }});
  const [a,b]=await Promise.all([directory.getOrCreate(alice,signal),directory.getOrCreate(alice,signal)]);
  assert.equal(a,b);
  assert.equal(items.size,1);
  assert.equal(calls.filter(call=>call.kind==='put').length,2);
  assert.equal(calls.filter(call=>call.kind==='get').length,3);
});

test('an uncertain put may return only a strongly reread persisted ID; no second write', async () => {
  const committed=fixture({putAcknowledgementFailure:'TimeoutError'});
  const id=await committed.directory.getOrCreate(alice,signal);
  assert.equal(id,[...committed.items.values()][0].opaqueId);
  const unknown=fixture({putAcknowledgementFailure:'TimeoutError',hideResult:true});
  await assert.rejects(unknown.directory.getOrCreate(alice,signal),{code:'RETRY_LATER'});
  assert.equal(unknown.calls.filter(call=>call.kind==='put').length,1);
});

test('corrupt mappings fail closed, and an already aborted signal makes no SDK call', async () => {
  const {directory,items,calls}=fixture();
  await directory.getOrCreate(alice,signal);
  [...items.values()][0].opaqueId='broken';
  await assert.rejects(directory.getOrCreate(alice,signal),{code:'RETRY_LATER'});
  const count=calls.length;
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(directory.getOrCreate(bob,controller.signal),{name:'AbortError'});
  assert.equal(calls.length,count);
});

test('actual scoring adapter still treats a present run as missing to a different identity', async () => {
  const {directory,client}=fixture();
  const ownerA=await directory.getOrCreate(alice,signal);
  const ownerB=await directory.getOrCreate(bob,signal);
  const store=new DynamoScoreStorage(client,table,()=>5000);
  const run={id:'run1',gameId:'breakout',boardId:'breakout-v1',rulesVersion:'breakout-v1',seed:42,expiresAtMs:60_000};
  await store.issue(run,ownerA);
  await assert.rejects(store.finish(run.id,ownerB,'b'.repeat(64),'Player',()=>assert.fail('must not verify foreign replay')),{code:'RUN_NOT_FOUND'});
});

test('the same verified sub is namespaced to its trusted issuer', async () => {
  const {client,directory,items}=fixture();
  const another=new ScoreOwnerDirectory(client,table,issuer+'OtherPool');
  const first=await directory.getOrCreate(alice,signal);
  assert.equal(await another.lookup(alice,signal),null);
  const second=await another.getOrCreate(alice,signal);
  assert.notEqual(first,second);
  assert.equal(await directory.lookup(alice,signal),first);
  assert.equal(items.size,2);
});
