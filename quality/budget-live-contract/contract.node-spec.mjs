import {makeBudgetStop} from '../../ipad-f07-budget/budget-stop.ts';
import {test} from 'node:test';
import {deepEqual, equal, throws} from 'node:assert/strict';
import {synthProposal, freezePlan} from './contract.mjs';
const account = '000000000000';
const proposal = synthProposal(account, 1600);
const budgetArn = 'arn:aws:budgets::000000000000:budget/ipad-game-monthly';
const stopArn = proposal.topics.stop.arn;
const poll = {kind:'trusted-billing-poll'};
const alarm = {kind:'sns', topicArn:stopArn, sourceAccount:account, budgetArn, actualThreshold:100};
const month = '2026-12';
const open = {state:'OPEN', revision:0};
const spent = {month, budgetArn, currency:'USD', limitCents:1600, actualCents:1600, tagCoverageVerified:true, fresh:true};
const lower = {...spent, actualCents:1599};

test('precise single-tag AWS proposal and dedicated actual stop topic', () => {
  equal(proposal.phase, 'OFFLINE_NOT_DEPLOYABLE');
  deepEqual(proposal.budget.CostFilters, {TagKeyValue:['user:Project$ipad-game']});
  deepEqual(proposal.budget.BudgetLimit,{Amount:'16.00', Unit:'USD'});
  deepEqual(proposal.subscriptions.map(({Notification:n, Subscribers:[s]}) => [n.Threshold,n.NotificationType,s.SubscriptionType,s.Address]), [
    [50,'ACTUAL','SNS',proposal.topics.warning.arn], [80,'ACTUAL','SNS',proposal.topics.warning.arn], [100,'ACTUAL','SNS',stopArn],
  ]);
  const [principal, source, arn, allow] = proposal.topics.stop.publishPolicy.Statement;
  equal(principal.Condition.StringNotEquals['aws:PrincipalServiceName'],'budgets.amazonaws.com');
  equal(source.Condition.StringNotEquals['aws:SourceAccount'],account);
  equal(arn.Condition.ArnNotEquals['aws:SourceArn'],budgetArn);
  equal(allow.Condition.ArnEquals['aws:SourceArn'],budgetArn);
  for (const statement of [principal, source, arn, allow]) {
    equal(statement.Resource,stopArn);
    equal(statement.Action,'sns:Publish');
  }
  throws(() => synthProposal(account, 1601));
  throws(() => synthProposal('*', 1600));
});

test('wrong SNS origin, source account, budget or threshold always fail closed', () => {
  for (const bad of [{...alarm, topicArn:proposal.topics.warning.arn}, {...alarm, budgetArn:'other'},
    {...alarm, sourceAccount:'111111111111'}, {...alarm, actualThreshold:80}, {kind:'raw-event'}]) {
    deepEqual(freezePlan(account,1600,month,open,bad,spent), {status:'ORIGIN_REJECTED', releaseOpen:false, next:[]});
  }
});

test('fail closed on stale, wrongly attributed or contradictory billing facts', () => {
  for (const bad of [{...lower, fresh:false}, {...lower, tagCoverageVerified:false}, {...lower, month:'2026-11'},
    {...lower, limitCents:3200}, {...lower, actualCents:-1}, {...lower, currency:'JPY'}])
    equal(freezePlan(account,1600,month,open,poll,bad).status,'BILLING_UNVERIFIED');
  equal(freezePlan(account,1600,month,open,alarm,lower).status,'RECONCILE_ALERT');
  equal(freezePlan(account,1600,month,open,poll,lower).releaseOpen,true);
});

test('100% equality or overshoot closes releases before target operations', () => {
  for (const [origin, fact] of [[poll, spent], [alarm, {...spent, actualCents:1700}]]) {
    deepEqual(freezePlan(account,1600,month,open,origin,fact), {status:'LATCH_FIRST', releaseOpen:false,
      next:[{op:'persist-latch',expectedRevision:0,value:{state:'FREEZING',revision:1,month}}]});
  }
});

test('reconcile only exact functions, partial failure stays frozen, all zero verifies', () => {
  const latch = {state:'FREEZING', revision:1, month};
  const [a] = proposal.targetArns;
  deepEqual(proposal.targetArns,['arn:aws:lambda:ap-northeast-1:000000000000:function:ipad-game-platform-live-api']);
  const missing = freezePlan(account,1600,month,latch,alarm,spent,{unrelated:0});
  deepEqual(missing.next,[a].map((arn) => ({op:'read-reserved-concurrency',arn})));
  const partial = freezePlan(account,1600,month,latch,alarm,spent,{[a]:2,'other':3});
  deepEqual(partial.next,[{op:'set-reserved-concurrency',arn:a,value:0}]);
  equal(partial.releaseOpen,false);
  const final = freezePlan(account,1600,month,latch,alarm,spent,{[a]:0});
  deepEqual(final.next,[{op:'persist-latch',expectedRevision:1,value:{state:'FROZEN',revision:2,month}}]);
});

test('redelivery, a new month and a lower bill never automatically resume', () => {
  const latched = {state:'FROZEN', revision:2, month};
  for (const tick of [month, '2027-01']) {
    const stopped = Object.fromEntries(proposal.targetArns.map((arn) => [arn,0]));
    const result = freezePlan(account,1600,tick,latched,poll,{...lower,month:tick},stopped);
    deepEqual(result,{status:'FROZEN', releaseOpen:false, next:[]});
  }
});

test('frozen drift is detected but never restores capacity: no-reservation is not zero', () => {
  const latched = {state:'FROZEN', revision:2, month};
  const [a] = proposal.targetArns;
  deepEqual(proposal.targetArns,['arn:aws:lambda:ap-northeast-1:000000000000:function:ipad-game-platform-live-api']);
  const drift = freezePlan(account,1600,month,latched,poll,lower,{[a]:null});
  deepEqual(drift.next,[{op:'set-reserved-concurrency',arn:a,value:0}]);
  equal(drift.releaseOpen,false);
  equal(freezePlan(account,1600,month,latched,poll,lower,null).status,'CHECK_STOP');
});

test('dedicated proposed stop topic is accepted by the runtime handler', () => {
  const config = {accountId:account, topicArn:stopArn, targetFunctionArn:proposal.targetArns[0]};
  const unused = async () => { throw new Error('unexpected adapter call'); };
  const adapter = {isComplete:unused, ensureStopped:unused, complete:unused};
  equal(typeof makeBudgetStop(config, adapter), 'function');
  throws(() => makeBudgetStop({...config, topicArn:proposal.topics.warning.arn}, adapter), /dedicated project resources/);
  throws(() => makeBudgetStop({...config, topicArn:stopArn.replace(account,'111111111111')}, adapter), /dedicated project resources/);
});
