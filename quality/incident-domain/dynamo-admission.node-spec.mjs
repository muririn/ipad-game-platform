import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { planIncidentAdmission } from './dynamo-admission.ts';

const table = 'fixture-incident';
const observation = {source: 'browser', namespace: randomUUID(), deliveryId: randomUUID()};
const aBody = '{"code":"SAVE_CHECK_FAILED","severity":"warning"}';
const bBody = '{"code":"RANK_CHECK_FAILED","severity":"error"}';
const correlation = randomUUID();
function planned(meta = observation, body = aBody) {
  const plan = planIncidentAdmission(table, meta, body);
  assert.ok(plan);
  return plan;
}
function write(plan, group) {
  const result = plan.transaction(group, correlation);
  assert.equal(result.status, 'ready');
  return new TransactWriteCommand(result.command).input.TransactItems;
}
test('a known retry has a single cross-worker receipt key; source and namespace isolate the same token', () => {
  const first = planned();
  const retry = planned({...observation});
  const otherSignal = planned(observation, bBody);
  for (const cmd of [first.receiptRead, first.groupRead]) assert.equal(new GetCommand(cmd).input.ConsistentRead, true);
  assert.deepEqual(retry.receiptRead.Key, first.receiptRead.Key);
  assert.deepEqual(otherSignal.receiptRead.Key, first.receiptRead.Key);
  assert.notDeepEqual(otherSignal.groupRead.Key, first.groupRead.Key);
  assert.notDeepEqual(planned({...observation, source: 'lambda'}).receiptRead.Key, first.receiptRead.Key);
  assert.notDeepEqual(planned({...observation, namespace: randomUUID()}).receiptRead.Key, first.receiptRead.Key);
  const [receipt, group] = write(first);
  assert.equal(receipt.Put.ConditionExpression, 'attribute_not_exists(PK)');
  assert.equal(group.Put.ConditionExpression, 'attribute_not_exists(PK)');
  assert.equal(group.Put.Item.generation, 1);
  assert.equal(group.Put.Item.acknowledgedGeneration, 0);
  assert.equal(group.Put.Item.backendObserved, false);
  for (const privateValue of [observation.deliveryId, observation.namespace, aBody]) {
    assert.ok(!JSON.stringify([receipt, group]).includes(privateValue));
  }
  assert.equal(retry.reconcile(receipt.Put.Item), 'duplicate');
  assert.equal(otherSignal.reconcile(receipt.Put.Item), 'conflict');
  assert.equal(first.reconcile(undefined), 'unresolved');
  assert.equal(first.reconcile({...receipt.Put.Item, SK: 'wrong-key'}), 'malformed');
  assert.equal(first.reconcile({...receipt.Put.Item, fingerprint: 'unknown'}), 'malformed');
});
test('one command conditions receipt + group CAS and never rewrites publication state', () => {
  const first = planned();
  const [, {Put: {Item: initial}}] = write(first);
  const snapshot = {...initial, generation: 9, acknowledgedGeneration: 6, backendObserved: true, lease: 'existing'};
  const [receipt, {Update: group}] = write(first, snapshot);
  assert.equal(receipt.Put.ConditionExpression, 'attribute_not_exists(PK)');
  assert.equal(group.ConditionExpression, '#g = :seen AND #c = :corr AND #f = :fingerprint');
  assert.equal(group.UpdateExpression, 'SET #g = :next');
  assert.deepEqual(group.ExpressionAttributeValues, {
    ':seen': 9, ':next': 10, ':corr': correlation, ':fingerprint': initial.fingerprint,
  });
  const [, backend] = write(planned({...observation, source: 'lambda'}), snapshot);
  assert.equal(backend.Update.UpdateExpression, 'SET #g = :next, #b = :observed');
  assert.equal(backend.Update.ExpressionAttributeValues[':observed'], true);
  assert.equal(first.transaction({...snapshot, generation: 256}, correlation).status, 'saturated');
  for (const badRow of [{...snapshot, generation: 257}, {...snapshot, acknowledgedGeneration: 10},
    {...snapshot, SK: 'wrong'}, {...snapshot, code: 'other'}]) {
    assert.equal(first.transaction(badRow, correlation).status, 'malformed');
  }
});
test('no caller-selected source/identity in input and canonical bounded content only', () => {
  const unknownSeverity = JSON.stringify({code: 'SAVE_CHECK_FAILED', severity: 'unknown'});
  const forgedSource = JSON.stringify({code: 'SAVE_CHECK_FAILED', severity: 'warning', source: 'lambda'});
  for (const body of [aBody + ' ', unknownSeverity, forgedSource,
    '{"code":"secret","code":"SAVE_CHECK_FAILED","severity":"warning"}', 'x'.repeat(2049)]) {
    assert.equal(planIncidentAdmission(table, observation, body), undefined);
  }
  assert.equal(planIncidentAdmission(table, {...observation, source: 'unknown'}, aBody), undefined);
  assert.equal(planIncidentAdmission(table, {...observation, namespace: 'untrusted'}, aBody), undefined);
  assert.equal(planIncidentAdmission(table, {...observation, deliveryId: 'untrusted'}, aBody), undefined);
});
