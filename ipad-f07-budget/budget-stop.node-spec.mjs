import assert from 'node:assert/strict';
import test from 'node:test';
import { makeBudgetStop, assertNoAlwaysOnResources } from './budget-stop.ts';
const accountId = '123456789012';
const topicArn = `arn:aws:sns:ap-northeast-1:${accountId}:ipad-game-platform-prod-budget-stop-100`;
const targetFunctionArn = `arn:aws:lambda:ap-northeast-1:${accountId}:function:ipad-game-platform-prod-api`;
const config = {accountId, topicArn, targetFunctionArn};
const now = () => Date.parse('2026-12-25T00:00:00Z');
const marked = () => ({
  EventSource: 'aws:sns', EventVersion: '1.0',
  EventSubscriptionArn: topicArn + ':00000000-0000-0000-0000-000000000001',
  Sns: {TopicArn: topicArn, Timestamp: '2026-12-24T23:00:00.000Z', Type: 'Notification', Message: 'unused'},
});
function harness() {
  const events = [];
  const ledger = new Set();
  const adapter = {
    isComplete: async (arn, month) => ledger.has(arn + month),
    ensureStopped: async arn => { events.push(arn); },
    complete: async (arn, month) => { ledger.add(arn + month); },
  };
  return {events, adapter};
}
test('trusted infrastructure event stops only fixed API and retry does not act again', async () => {
  const {events, adapter} = harness();
  const handle = makeBudgetStop(config, adapter, now);
  const record = marked();
  record.Sns.Message = '{"target":"other-function","desiredConcurrency":12}';
  assert.equal(await handle({Records: [record]}), 'stopped');
  assert.equal(await handle({Records: [marked()]}), 'already-stopped');
  assert.deepEqual(events, [targetFunctionArn]);
});
test('foreign SNS, non-100 topic, stale events, forged sub ARN, wrong target and multi-record batch never act', async () => {
  const {events, adapter} = harness();
  const handle = makeBudgetStop(config, adapter, now);
  const record = marked();
  await assert.rejects(handle({Records: [{...record, Sns: {...record.Sns, TopicArn: topicArn.replace('123456789012','999456789012')}}]}));
  await assert.rejects(handle({Records: [{...record, EventSubscriptionArn: 'fake'}]}));
  await assert.rejects(handle({Records: [record, record]}));
  await assert.rejects(handle({Records: [{...record, Sns: {...record.Sns, Timestamp: '2026-12-32T00:00:00Z'}}]}));
  assert.throws(() => makeBudgetStop({...config, topicArn: topicArn.replace(/100$/,'80')}, adapter));
  assert.throws(() => makeBudgetStop({...config, targetFunctionArn: targetFunctionArn + ':alias'}, adapter));
  assert.equal(await handle({Records: [{...record, Sns: {...record.Sns, Timestamp: '2026-11-30T00:00:00Z'}}]}), 'stale');
  assert.deepEqual(events, []);
});
test('stop failure remains retryable and a failed completion retries the idempotent mutation', async () => {
  const {events, adapter} = harness();
  const stop = adapter.ensureStopped;
  const complete = adapter.complete;
  let stopperFails = true;
  let completeFails = true;
  adapter.ensureStopped = async (...args) => {
    if (stopperFails) { stopperFails = false; throw new Error('stop unavailable'); }
    return stop(...args);
  };
  adapter.complete = async (...args) => {
    if (completeFails) { completeFails = false; throw new Error('ledger unavailable'); }
    return complete(...args);
  };
  const handle = makeBudgetStop(config, adapter, now);
  const input = {Records: [marked()]};
  await assert.rejects(handle(input), /stop unavailable/);
  await assert.rejects(handle(input), /ledger unavailable/);
  assert.equal(await handle(input), 'stopped');
  assert.equal(await handle(input), 'already-stopped');
  assert.deepEqual(events, [targetFunctionArn, targetFunctionArn]);
});

test('synth gate allows ordinary Lambda concurrency, rejects always-on and provisioned services', () => {
  const app = (Type, Properties = {}) => ({Resources: {app: {Type, Properties}}});
  assert.doesNotThrow(() => assertNoAlwaysOnResources(app('AWS::Lambda::Function', {ReservedConcurrentExecutions: 2})));
  for (const type of ['AWS::EC2::NatGateway','AWS::EC2::Instance','AWS::ECS::Service','AWS::AppRunner::Service']) {
    assert.throws(() => assertNoAlwaysOnResources(app(type)), /Prohibited/);
  }
  assert.throws(() => assertNoAlwaysOnResources(app('AWS::Lambda::Alias',{
    ProvisionedConcurrencyConfig: {ProvisionedConcurrentExecutions: 1},
  })), /Prohibited/);
});
