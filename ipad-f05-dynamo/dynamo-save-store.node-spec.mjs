import { Buffer } from 'node:buffer';
import test from 'node:test';
import assert from 'node:assert/strict';
import {GetCommand, TransactWriteCommand} from '@aws-sdk/lib-dynamodb';
import {SaveService} from '../ipad-f05/save-service.ts';
import {DynamoSaveStore, SaveUnavailable} from './dynamo-save-store.ts';

const TABLE='offline-test-table';
const NOW=1730000000000;
const id='request_0001';
const req=(payload, expectedRevision=0, requestId=id)=>({requestId,expectedRevision,payload});
const encoded=({PK,SK})=>PK+'|'+SK;
const cancellation=()=>Object.assign(new Error('cancelled'),{name:'TransactionCanceledException'});
function fixture(){
  const rows=new Map();
  const calls=[];
  const client={
    lost:false, cancel:false, error:false,
    async send(command, {abortSignal}){
      calls.push(command);
      abortSignal.throwIfAborted();
      const input=command.input;
      if (command instanceof GetCommand){
        assert.equal(input.ConsistentRead,true);
        assert.equal(input.TableName,TABLE);
        return {Item:globalThis.structuredClone(rows.get(encoded(input.Key)))};
      }
      assert.ok(command instanceof TransactWriteCommand);
      assert.equal(input.TransactItems.length,2);
      const [save,rec]=input.TransactItems.map(x=>x.Put);
      assert.equal(save.TableName,TABLE);
      assert.equal(rec.TableName,TABLE);
      assert.equal(save.Item.PK,rec.Item.PK);
      assert.equal(save.Item.SK,'CURRENT');
      assert.match(rec.Item.SK,/^ACK#/);
      assert.equal(rec.ConditionExpression,'attribute_not_exists(PK)');
      assert.equal('purgeAtSec' in save.Item,false);
      assert.equal(rec.Item.purgeAtSec,NOW/1000+86400);
      assert.equal('snapshot' in rec.Item,false);
      const before=rows.get(encoded(save.Item));
      if(client.error) throw new Error('fixture transport error');
      if(client.cancel || rows.has(encoded(rec.Item))) throw cancellation();
      if(save.ConditionExpression==='attribute_not_exists(PK)'){
        if(before) throw cancellation();
      }else{
        assert.equal(save.ConditionExpression,'#rev = :prev');
        assert.equal(save.ExpressionAttributeNames['#rev'],'revision');
        if(before?.revision!==save.ExpressionAttributeValues[':prev']) throw cancellation();
      }
      // Atomic fixture commit: neither item changes until both conditions are met.
      rows.set(encoded(save.Item),globalThis.structuredClone(save.Item));
      rows.set(encoded(rec.Item),globalThis.structuredClone(rec.Item));
      if(client.lost) throw new Error('lost ack');
      return {};
    },
  };
  return {rows,calls,client,service:()=>new SaveService(new DynamoSaveStore(client,TABLE,()=>NOW))};
}
test('first save and independent fresh session; strong read, isolated owner and game',async()=>{
  const f=fixture(), service=f.service();
  assert.equal(await service.get('ada','breakout'),null);
  const accepted=await service.put('ada','breakout',req({x:1}));
  accepted.payload.x=99;
  assert.deepEqual(await f.service().get('ada','breakout'),{revision:1,payload:{x:1}});
  assert.equal(await service.get('bob','breakout'),null);
  assert.equal(await service.get('ada','puzzle'),null);
  await service.put('bob','breakout',req(1));
  await service.put('ada','puzzle',req(2));
  assert.equal(f.rows.size,6);
  assert.ok([...f.rows.values()].every(x=>x.PK.startsWith('SAVE#')&&!('RankPK' in x)));
});
test('response loss resolves via receipt; same command after subsequent saves returns original revision',async()=>{
  const f=fixture(); f.client.lost=true;
  const first=await f.service().put('ada','breakout',req({z:true,a:1}));
  assert.equal(f.calls.length,2);
  f.client.lost=false;
  await f.service().put('ada','breakout',req({x:2},1,'request_0002'));
  assert.deepEqual(await f.service().put('ada','breakout',req({a:1,z:true})),first);
  assert.deepEqual(await f.service().get('ada','breakout'),{revision:2,payload:{x:2}});
  assert.equal(f.rows.size,3);
});
test('same request ID with changed data or base version cannot alter an accepted save', async()=>{
  const f=fixture(), s=f.service(); await s.put('ada','breakout',req(1));
  await assert.rejects(s.put('ada','breakout',req(2)),{code:'IDEMPOTENCY_MISMATCH'});
  await assert.rejects(s.put('ada','breakout',req(1,1)),{code:'IDEMPOTENCY_MISMATCH'});
  assert.equal(f.rows.size,2);
});
test('two sessions: one conditional winner, stale action receives conflict, no orphan receipt',async()=>{
  const f=fixture();
  const outcomes=await Promise.allSettled([1,2].map(n=>f.service().put('ada','breakout',req(n,0,'request_000'+n))));
  assert.equal(outcomes.filter(o=>o.status==='fulfilled').length,1);
  assert.equal(outcomes.find(o=>o.status==='rejected').reason.code,'CONFLICT');
  assert.equal(f.rows.size,2);
});
test('oversized multi-byte payload or forged owner rejected before SDK; exact 32 KiB accepted', async()=>{
  const f=fixture(), s=f.service();
  await assert.rejects(s.put('ada','breakout',req('あ'.repeat(11000))),{code:'BAD_REQUEST'});
  await assert.rejects(s.put('ada','breakout',{...req(1),ownerId:'bob'}),{code:'BAD_REQUEST'});
  assert.equal(f.calls.length,0);
  const max='x'.repeat(32766);
  await s.put('ada','breakout',req(max));
  assert.equal(Buffer.byteLength(f.rows.get('SAVE#ada#GAME#breakout|CURRENT').snapshot),32768);
});
test('transient error or cancellation without revision change never fabricates conflict or acknowledgment',async()=>{
  const f=fixture();f.client.cancel=true;
  await assert.rejects(f.service().put('ada','breakout',req(1)),SaveUnavailable);
  f.client.error=true;
  await assert.rejects(f.service().put('ada','breakout',req(1)),SaveUnavailable);
  assert.equal(f.rows.size,0);
});
test('expiry affects only receipt; replay of stale request cannot overwrite durable row',async()=>{
  const f=fixture(),s=f.service();
  await s.put('ada','breakout',req(1));
  f.rows.delete('SAVE#ada#GAME#breakout|ACK#request_0001');
  await assert.rejects(s.put('ada','breakout',req(1)),{code:'CONFLICT'});
  assert.deepEqual(await s.get('ada','breakout'),{revision:1,payload:1});
});
test('deadline aborts stalled I/O, and no new SDK call starts after deadline',async()=>{
  let calls=0, aborted=false;
  const client={send(_command,{abortSignal}){
    calls++;
    abortSignal.addEventListener('abort',()=>{aborted=true;},{once:true});
    return new Promise(()=>{});
  }};
  const s=new SaveService(new DynamoSaveStore(client,TABLE,()=>NOW,20));
  await assert.rejects(s.put('ada','breakout',req(1)),SaveUnavailable);
  assert.equal(aborted,true);
  assert.equal(calls,1);
});
test('mismatched partition or malformed saved JSON is not exposed',async()=>{
  const f=fixture();const key='SAVE#ada#GAME#breakout|CURRENT';
  f.rows.set(key,{PK:'UNRELATED',SK:'CURRENT',revision:2,snapshot:'"unrelated"'});
  await assert.rejects(f.service().get('ada','breakout'),SaveUnavailable);
  f.rows.set(key,{PK:'SAVE#ada#GAME#breakout',SK:'CURRENT',revision:2,snapshot:'{'});
  await assert.rejects(f.service().get('ada','breakout'),SaveUnavailable);
});
test('an identical concurrent winner committing between two reads resolves successfully',async()=>{
  const f=fixture();
  const winner=fixture();
  const original=await winner.service().put('ada','breakout',req(3));
  f.client.cancel=true;
  const send=f.client.send.bind(f.client);
  let delayed=true;
  f.client.send=async (command,opts)=>{
    const output=await send(command,opts);
    if(delayed && command instanceof GetCommand && command.input.Key.SK.startsWith('ACK#')){
      delayed=false;
      for(const [k,v] of winner.rows) f.rows.set(k,v);
    }
    return output;
  };
  assert.deepEqual(await f.service().put('ada','breakout',req(3)),original);
  assert.equal(f.calls.filter(x=>x instanceof TransactWriteCommand).length,1);
});
