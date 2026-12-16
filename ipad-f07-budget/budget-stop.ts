// Portable, credential-free policy. A production adapter must supply SNS/IAM
// authorization, a durable ledger, and single-writer invocation semantics.
export interface Config {
  accountId: string;
  topicArn: string;
  targetFunctionArn: string;
}

export interface StopAdapter {
  /** A durable, strongly consistent read keyed by the configured function and month. */
  isComplete(functionArn: string, utcMonth: string): Promise<boolean>;
  /** Only SetReservedConcurrency(0) for the named API function; confirm by reading back. */
  ensureStopped(functionArn: string): Promise<void>;
  /** Idempotently write completion only after the stop is confirmed. */
  complete(functionArn: string, utcMonth: string): Promise<void>;
}

type Result = 'stopped' | 'already-stopped' | 'stale';
const REGION = 'ap-northeast-1';
const SNS_UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const timePattern = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid SNS event');
  return value as Record<string, unknown>;
}

/** Never use this as an HTTP webhook. Envelope fields are defense in depth, not SNS authentication. */
export function makeBudgetStop(config: Config, adapter: StopAdapter, clock = Date.now) {
  const {accountId, topicArn, targetFunctionArn} = config;
  const topicPrefix = `arn:aws:sns:${REGION}:${accountId}:`;
  const targetPrefix = `arn:aws:lambda:${REGION}:${accountId}:function:`;
  const topic = topicArn.slice(topicPrefix.length);
  const fn = targetFunctionArn.slice(targetPrefix.length);
  if (!/^\d{12}$/.test(accountId) ||
      !topicArn.startsWith(topicPrefix) || !/^ipad-game-platform-[a-z0-9-]*budget-stop-100$/.test(topic) ||
      !targetFunctionArn.startsWith(targetPrefix) || !/^ipad-game-platform-[a-z0-9-]*api$/.test(fn)) {
    throw new Error('Budget stopper requires dedicated project resources in the same Tokyo account');
  }
  const subscription = new RegExp('^' + topicArn + ':' + SNS_UUID + '$');

  return async (event: unknown): Promise<Result> => {
    const {Records} = object(event);
    // SNS direct trigger delivers a single record; do not partially process arbitrary batches.
    if (!Array.isArray(Records) || Records.length !== 1) throw new Error('Invalid SNS batch');
    const record = object(Records[0]);
    const sns = object(record.Sns);
    if (record.EventSource !== 'aws:sns' || record.EventVersion !== '1.0' ||
        typeof record.EventSubscriptionArn !== 'string' || !subscription.test(record.EventSubscriptionArn) ||
        sns.Type !== 'Notification' || sns.TopicArn !== topicArn ||
        typeof sns.Timestamp !== 'string' || !timePattern.test(sns.Timestamp)) throw new Error('Unexpected SNS source');

    const sentAt = Date.parse(sns.Timestamp);
    const now = clock();
    if (!Number.isFinite(now) || !Number.isFinite(sentAt) || sentAt > now + 5 * 60_000 ||
        new Date(sentAt).toISOString().slice(0, 19) !== sns.Timestamp.slice(0, 19)) {
      throw new Error('Invalid SNS event timestamp');
    }
    // SNS does not supply a structured billing period in its envelope. Treat
    // timestamp as the notification month only, and alarm/operator-review stale events.
    const month = new Date(sentAt).toISOString().slice(0, 7);
    if (month !== new Date(now).toISOString().slice(0, 7)) return 'stale';
    // Publisher scope and threshold come from dedicated SNS/IAM routes, not message text.
    // Single writer; if execution crashes after applying 0, setting it again is safe.
    if (await adapter.isComplete(targetFunctionArn, month)) return 'already-stopped';
    await adapter.ensureStopped(targetFunctionArn);
    await adapter.complete(targetFunctionArn, month);
    return 'stopped';
  };
}

/** Opt-in synth gate: validates every application-stack template; not an IaC deployment.
 * Keep complementary review for indirect provisioning and external dependencies.
 */
export function assertNoAlwaysOnResources(template: unknown): void {
  const {Resources} = object(template);
  for (const [id, raw] of Object.entries(object(Resources))) {
    const {Type, Properties} = object(raw);
    if (typeof Type !== 'string') throw new Error(`Missing CloudFormation resource type: ${id}`);
    if (/^AWS::(?:ECS|EKS|AppRunner|ElasticBeanstalk|AutoScaling|Lightsail)::/.test(Type) ||
        ['AWS::EC2::NatGateway', 'AWS::EC2::Instance', 'AWS::EC2::LaunchTemplate'].includes(Type)) {
      throw new Error(`Prohibited project resource: ${id} (${Type})`);
    }
    if (Type.startsWith('AWS::Lambda::') && Properties !== undefined &&
        Object.hasOwn(object(Properties), 'ProvisionedConcurrencyConfig')) {
      throw new Error(`Prohibited provisioned Lambda concurrency: ${id}`);
    }
  }
}
