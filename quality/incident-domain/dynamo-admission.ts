import { createHash } from 'node:crypto';
import type { GetCommandInput, TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import { LIMITS, parse, uuid, type Source } from './incident.ts';

type TrustedObservation = Readonly<{source: Source; namespace: string; deliveryId: string}>;
type Row = Readonly<Record<string, unknown>>;
const partition = 'HEALTH#V1';
const isUuid = (value: unknown): value is string => typeof value === 'string' && value.length === 36 && uuid.test(value);
const fingerprintOf = ({code, severity}: {code: string; severity: string}) => 'v1:' + code + ':' + severity;
const validFingerprint = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length > 80) return false;
  const [prefix, code, severity, extra] = value.split(':');
  return prefix === 'v1' && extra === undefined && !!parse(JSON.stringify({code, severity}));
};
const tableName = /^[A-Za-z0-9_.-]{3,255}$/;
const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
const absent = 'attribute_not_exists(PK)';

/** Offline plan only. A real adapter must prove the admission gate has consumed
 * this attempt and supply trusted route/producer metadata, never report JSON.
 * Neither a UUID nor a generated plan authenticates a caller or permits AWS I/O.
 */
export function planIncidentAdmission(table: string, trusted: TrustedObservation, body: string) {
  const parsed = parse(body);
  if (!parsed || body !== JSON.stringify(parsed) || typeof table !== 'string' || !tableName.test(table) ||
      !trusted || (trusted.source !== 'browser' && trusted.source !== 'lambda') ||
      !isUuid(trusted.namespace) || !isUuid(trusted.deliveryId)) return;
  const signal = parsed; const source = trusted.source;
  const fingerprint = fingerprintOf(signal);
  // Ordered tuples are unambiguous. Exclude the body/fingerprint so reuse of
  // the same event ID for a different signal is a conflict, not a new receipt.
  const digest = createHash('sha256').update(JSON.stringify(
    ['incident-receipt-v1', source, trusted.namespace, trusted.deliveryId],
  )).digest('hex');
  const receipt = Object.freeze({PK: partition, SK: 'RECEIPT#' + digest});
  const group = Object.freeze({PK: partition, SK: 'GROUP#' + fingerprint});
  const read = (Key: typeof receipt): GetCommandInput => ({TableName: table, Key, ConsistentRead: true});

  // After a failed/ambiguous write, run only against a strongly consistent
  // receipt read. No row is not proof that an earlier write won't commit.
  function reconcile(item: unknown): 'unresolved' | 'duplicate' | 'conflict' | 'malformed' {
    if (item === undefined) return 'unresolved';
    if (!isRow(item) || item.PK !== receipt.PK || item.SK !== receipt.SK || !validFingerprint(item.fingerprint)) return 'malformed';
    return item.fingerprint === fingerprint ? 'duplicate' : 'conflict';
  }

  function transaction(existing: unknown, newCorrelation: string):
    {status: 'ready'; command: TransactWriteCommandInput} | {status: 'malformed' | 'saturated'} {
    const Put = {TableName: table, Item: {...receipt, fingerprint}, ConditionExpression: absent};
    if (existing === undefined) {
      if (!isUuid(newCorrelation)) return {status: 'malformed'};
      return {status: 'ready', command: {TransactItems: [{Put}, {Put: {
        TableName: table, ConditionExpression: absent,
        Item: {...group, fingerprint, ...signal, correlationId: newCorrelation,
          generation: 1, acknowledgedGeneration: 0, backendObserved: source === 'lambda'},
      }}]}};
    }
    if (!isRow(existing) || existing.PK !== group.PK || existing.SK !== group.SK ||
        existing.fingerprint !== fingerprint || existing.code !== signal.code || existing.severity !== signal.severity ||
        !isUuid(existing.correlationId) || typeof existing.generation !== 'number' ||
        !Number.isSafeInteger(existing.generation) || existing.generation < 1 ||
        existing.generation > LIMITS.aggregate || typeof existing.backendObserved !== 'boolean' ||
        typeof existing.acknowledgedGeneration !== 'number' || !Number.isSafeInteger(existing.acknowledgedGeneration) ||
        existing.acknowledgedGeneration < 0 || existing.acknowledgedGeneration > existing.generation) return {status: 'malformed'};
    if (existing.generation === LIMITS.aggregate) return {status: 'saturated'};
    const observed = source === 'lambda';
    return {status: 'ready', command: {TransactItems: [{Put}, {Update: {
      TableName: table, Key: group,
      ConditionExpression: '#g = :seen AND #c = :corr AND #f = :fingerprint',
      UpdateExpression: 'SET #g = :next' + (observed ? ', #b = :observed' : ''),
      ExpressionAttributeNames: {
        '#g': 'generation', '#c': 'correlationId', '#f': 'fingerprint',
        ...(observed ? {'#b': 'backendObserved'} : {}),
      },
      ExpressionAttributeValues: {
        ':seen': existing.generation, ':next': existing.generation + 1,
        ':corr': existing.correlationId, ':fingerprint': fingerprint,
        ...(observed ? {':observed': true} : {}),
      },
    }}]}};
  }

  return {receiptRead: read(receipt), groupRead: read(group), reconcile, transaction};
}
