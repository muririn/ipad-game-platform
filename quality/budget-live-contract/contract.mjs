/** Offline plan only: no CDK app, credentials, AWS adapter, or deployed handler. */
export const REGION = 'ap-northeast-1';
export const BUDGET = 'ipad-game-monthly';
export const COST_TAG = 'user:Project$ipad-game';
const topicNames = Object.freeze({warning:'ipad-game-budget-warnings', stop:'ipad-game-budget-stop-100'});
const lambdaNames = Object.freeze(['ipad-game-api', 'ipad-game-telemetry']);
const accountValid = (account) => typeof account === 'string' && /^[0-9]{12}$/.test(account);
const monthValid = (month) => typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
const amountValid = (cents) => Number.isSafeInteger(cents) && cents > 0 && cents <= 1600;
const topicArn = (account, purpose) => 'arn:aws:sns:' + REGION + ':' + account + ':' + topicNames[purpose];
const budgetArn = (account) => 'arn:aws:budgets::' + account + ':budget/' + BUDGET;
const targetArns = (account) => lambdaNames.map((name) => 'arn:aws:lambda:' + REGION + ':' + account + ':function:' + name);

function topicPolicy(account, purpose) {
  const arn = topicArn(account, purpose);
  // Separate denies (OR semantics across statements); otherwise another identity
  // in the account could publish on its own identity permission.
  const denies = [
    {StringNotEquals:{'aws:PrincipalServiceName':'budgets.amazonaws.com'}},
    {StringNotEquals:{'aws:SourceAccount':account}},
    {ArnNotEquals:{'aws:SourceArn':budgetArn(account)}},
  ].map((Condition) => ({Effect:'Deny', Principal:'*', Action:'sns:Publish', Resource:arn, Condition}));
  return {Version:'2012-10-17', Statement:[...denies,
    {Effect:'Allow', Principal:{Service:'budgets.amazonaws.com'}, Action:'sns:Publish', Resource:arn,
      Condition:{StringEquals:{'aws:SourceAccount':account}, ArnEquals:{'aws:SourceArn':budgetArn(account)}}},
  ]};
}

export function synthProposal(account, cents) {
  if (!accountValid(account) || !amountValid(cents)) throw new Error('invalid project account or approved USD limit');
  const subscriptions = [50,80,100].map((Threshold) => ({
    Notification:{Threshold, ThresholdType:'PERCENTAGE', NotificationType:'ACTUAL', ComparisonOperator:'GREATER_THAN'},
    Subscribers:[{SubscriptionType:'SNS', Address:topicArn(account, Threshold === 100 ? 'stop' : 'warning')}],
  }));
  const topics = Object.fromEntries(Object.keys(topicNames).map((purpose) =>
    [purpose, {arn:topicArn(account,purpose), publishPolicy:topicPolicy(account,purpose)}]));
  return {
    phase:'OFFLINE_NOT_DEPLOYABLE', region:REGION,
    budget:{BudgetName:BUDGET, BudgetType:'COST', TimeUnit:'MONTHLY',
      BudgetLimit:{Amount:(cents/100).toFixed(2), Unit:'USD'}, CostFilters:{TagKeyValue:[COST_TAG]},
      CostTypes:{IncludeTax:false, IncludeCredit:false, IncludeRefund:false}},
    subscriptions, topics, targetArns:targetArns(account),
  };
}

/**
 * Plan only. Caller must authenticate the normalized facts separately; arbitrary
 * SNS JSON can not supply these. Persist the generation before any stop command.
 */
export function freezePlan(account, cents, nowMonth, latch, origin, fact, concurrency = {}) {
  const denied = (status) => ({status, releaseOpen:false, next:[]});
  if (!accountValid(account) || !amountValid(cents) || !monthValid(nowMonth) ||
      !Number.isSafeInteger(latch?.revision) || latch.revision < 0 || latch.revision === Number.MAX_SAFE_INTEGER ||
      !['OPEN', 'FREEZING', 'FROZEN'].includes(latch.state)) return denied('INVALID');
  if (latch.state !== 'OPEN' && (!monthValid(latch.month) || latch.month > nowMonth)) return denied('INVALID');
  const command = (state) => ({op:'persist-latch', expectedRevision:latch.revision,
    value:{state, revision:latch.revision+1, month:state === 'FREEZING' ? nowMonth : latch.month}});
  const targets = targetArns(account);
  if (latch.state !== 'OPEN') {
    // An explicit null means successfully observed unreserved; missing means unknown.
    const known = (arn) => concurrency?.[arn] === null ||
      (Number.isSafeInteger(concurrency?.[arn]) && concurrency[arn] >= 0);
    if (!targets.every(known)) {
      return {...denied('CHECK_STOP'), next:targets.map((arn) => ({op:'read-reserved-concurrency', arn}))};
    }
    const running = targets.filter((arn) => concurrency[arn] !== 0);
    if (!running.length) return latch.state === 'FROZEN' ? denied('FROZEN') :
      {...denied('VERIFY_STOP'), next:[command('FROZEN')]};
    return {...denied('STOP_TARGETS'), next:running.map((arn) => ({op:'set-reserved-concurrency', arn, value:0}))};
  }
  const trustedPoll = origin?.kind === 'trusted-billing-poll';
  const trustedTopic = origin?.kind === 'sns' && origin.topicArn === topicArn(account,'stop') &&
    origin.budgetArn === budgetArn(account) && origin.sourceAccount === account && origin.actualThreshold === 100;
  if (!trustedPoll && !trustedTopic) return denied('ORIGIN_REJECTED');
  if (fact?.month !== nowMonth || fact.budgetArn !== budgetArn(account) || fact.currency !== 'USD' ||
      fact.limitCents !== cents || !Number.isSafeInteger(fact.actualCents) || fact.actualCents < 0 ||
      fact.tagCoverageVerified !== true || fact.fresh !== true) return denied('BILLING_UNVERIFIED');
  if (fact.actualCents >= cents) return {...denied('LATCH_FIRST'), next:[command('FREEZING')]};
  // A trusted late SNS alert and a contradictory cost read is never an open gate.
  if (trustedTopic) return denied('RECONCILE_ALERT');
  return {status:'OPEN', releaseOpen:true, next:[]};
}
