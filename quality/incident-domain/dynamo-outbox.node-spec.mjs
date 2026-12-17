import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {deserialize, serialize} from 'node:v8';
import {createDynamoIncidentOutbox} from './dynamo-outbox.ts';

const fingerprint='v1:SAVE_CHECK_FAILED:warning';
function fixture() {
  let now=1;
  const row={PK:'HEALTH#V1',SK:'GROUP#'+fingerprint,fingerprint,correlationId:randomUUID(),
    code:'SAVE_CHECK_FAILED',severity:'warning',backendObserved:true,generation:1,acknowledgedGeneration:0};
  const issues=new Set();
  let unknownCommit=false;
  const port={
    async read(q) {assert.equal(q.ConsistentRead,true);return deserialize(serialize(row));},
    async commit({TransactItems:[{Update:u},link]}) {
      const v=u.ExpressionAttributeValues;
      assert.equal(u.ConditionExpression,'#g = :g AND #c = :c AND '+(v[':rev']===undefined?'attribute_not_exists(#s)':'#s.#r = :rev'));
      const issue=link?.Put.Item.SK;
      if(row.generation!==v[':g']||row.correlationId!==v[':c']||
          row.outboxState?.rev!==v[':rev']||issues.has(issue)) return false;
      if (issue) issues.add(issue);
      row.outboxState=deserialize(serialize(v[':next']));
      row.acknowledgedGeneration=v[':ack'];
      if(unknownCommit) throw Error('ambiguous write');
      return true;
    },
  };
  return {row, worker:()=>createDynamoIncidentOutbox('game-test',port,()=>now,randomUUID),
    advance:(elapsed)=>{now+=elapsed;}, ambiguous:(value)=>{unknownCommit=value;}};
}
const noIssue={complete:true,matches:[]};
test('concurrent claim and reserve each grant access only once; stale leases cannot write',async()=>{
  const f=fixture(), a=f.worker(),b=f.worker();
  const claims=await Promise.all([a.claim(fingerprint),b.claim(fingerprint)]);
  assert.equal(claims.filter(Boolean).length,1);
  const claim=claims.find(Boolean);
  const grants=await Promise.all([a.reconcile(claim,noIssue),b.reconcile(claim,noIssue)]);
  assert.deepEqual(grants.map(g=>g.state).sort(),['blocked','create-once']);
  f.advance(30_000);
  const later=await b.claim(fingerprint);
  assert.ok(later);assert.notEqual(later.token,claim.token);
  assert.deepEqual(await a.reconcile(claim,noIssue),{state:'stale'});
  assert.equal(await a.release(claim),false);
  assert.deepEqual(await b.reconcile(later,noIssue),{state:'blocked'});
  assert.deepEqual(await b.reconcile(later,{complete:true,matches:[{managed:true,number:17,correlation:f.row.correlationId}]}),{state:'linked',issue:17});
  f.row.generation++;
  assert.equal(await b.acknowledge(later),true);
  assert.equal(f.row.acknowledgedGeneration,1);
  assert.equal((await a.claim(fingerprint)).generation,2);
});
test('an ambiguous reservation throws without granting a POST and is never regranted',async()=>{
  const f=fixture(), a=f.worker();
  const lease=await a.claim(fingerprint);
  f.ambiguous(true);
  await assert.rejects(a.reconcile(lease,noIssue),/ambiguous write/);
  f.ambiguous(false);
  assert.deepEqual(await a.reconcile(lease,noIssue),{state:'blocked'});
});
