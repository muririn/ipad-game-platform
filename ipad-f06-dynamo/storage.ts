import { randomUUID } from 'node:crypto';
import { emptySequence, gameKey, nextSequence, ownerKey, rankKey, runKey } from './keys.ts';

type Key = {pk: string; sk: string};
type Item = Record<string, string | number>;
type Named = {TableName: string};
type Condition = {ConditionExpression: string; ExpressionAttributeValues?: Item};
type TxItem =
  | {Put: Named & Condition & {Item: Item}}
  | {Update: Named & Condition & {Key: Key; UpdateExpression: string}}
  | {Delete: Named & Condition & {Key: Key}}
  | {ConditionCheck: Named & Condition & {Key: Key}};
type QueryInput = Named & {
  ConsistentRead: true; ScanIndexForward: true; Limit: number;
  KeyConditionExpression: string; ExpressionAttributeValues: Item; ProjectionExpression: string;
};

/** Map these document-shaped methods to SDK GetCommand, PutCommand, TransactWriteCommand and QueryCommand. */
export interface DocumentPort {
  get(input: Named & {Key: Key; ConsistentRead: true}): Promise<{Item?: Item}>;
  put(input: Named & Condition & {Item: Item}): Promise<unknown>;
  transactWrite(input: {TransactItems: TxItem[]; ClientRequestToken: string}): Promise<unknown>;
  query(input: QueryInput): Promise<{Items?: Item[]}>;
}

export type IssuedRun = Readonly<{
  id: string; gameId: string; boardId: string; rulesVersion: string;
  seed: number; expiresAtMs: number;
}>;
type Failure = 'RUN_NOT_FOUND' | 'RUN_EXPIRED' | 'IDEMPOTENCY_MISMATCH' | 'INVALID_SCORE' | 'RETRY_LATER';
export class StorageError extends Error {
  readonly code: Failure;
  constructor(code: Failure) { super(code); this.name = 'StorageError'; this.code = code; }
}

function str(item: Item, field: string): string {
  if (typeof item[field] !== 'string') throw new Error('Malformed score storage row');
  return item[field];
}
function num(item: Item, field: string): number {
  const value = item[field];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('Malformed score storage row');
  }
  return value;
}
const isDigest = (value: string) => /^[a-f0-9]{64}$/.test(value);
const exists = 'attribute_exists(pk)';
const absent = 'attribute_not_exists(pk)';
const retryable = (error: unknown) => {
  if (!(error instanceof Error)) return false;
  if (error.name === 'TransactionCanceledException') {
    const reasons = (error as Error & {CancellationReasons?: {Code?: string}[]}).CancellationReasons;
    return !reasons?.some(reason =>
      !['None', 'ConditionalCheckFailed', 'TransactionConflict', 'ProvisionedThroughputExceeded',
        'ThrottlingError'].includes(reason.Code ?? 'None'));
  }
  return ['TimeoutError', 'TransactionInProgressException', 'TransactionConflictException',
    'ThrottlingException', 'ProvisionedThroughputExceededException', 'InternalServerError',
    'RequestLimitExceeded', 'ServiceUnavailable', 'NetworkingError'].includes(error.name);
};

export class DynamoScoreStorage {
  readonly #client: DocumentPort;
  readonly #table: string;
  readonly #now: () => number;
  readonly #backoff: (attempt: number) => Promise<void>;

  constructor(client: DocumentPort, table: string, now = Date.now,
      backoff = (attempt: number) => new Promise<void>(resolve =>
        setTimeout(resolve, 8 * 2 ** attempt + Math.random() * 10))) {
    this.#client = client;
    this.#table = table;
    this.#now = now;
    this.#backoff = backoff;
  }

  async #get(Key: Key) {
    return (await this.#client.get({TableName: this.#table, Key, ConsistentRead: true})).Item;
  }

  async issue(run: IssuedRun, ownerDigest: string, retentionMs = 86_400_000): Promise<void> {
    ownerKey(ownerDigest);
    gameKey(run.gameId, run.boardId);
    if (!Number.isSafeInteger(run.expiresAtMs) || run.expiresAtMs <= this.#now() ||
        !Number.isSafeInteger(retentionMs) || retentionMs <= 0 ||
        !Number.isSafeInteger(run.expiresAtMs + retentionMs) ||
        !Number.isInteger(run.seed) || run.seed < 0 || run.seed > 0xffffffff ||
        !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(run.rulesVersion)) throw new RangeError('Invalid issued run');
    await this.#client.put({
      TableName: this.#table, ConditionExpression: absent,
      Item: {...runKey(run.id), gameId: run.gameId, boardId: run.boardId, rulesVersion: run.rulesVersion,
        seed: run.seed, expiresAtMs: run.expiresAtMs, ownerDigest, purgeAtSec: Math.ceil((run.expiresAtMs + retentionMs) / 1000)},
    });
  }

  async #readRun(key: Key, ownerDigest: string): Promise<Item> {
    const row = await this.#get(key);
    if (!row || row.ownerDigest !== ownerDigest || this.#now() >= num(row, 'purgeAtSec') * 1000) {
      throw new StorageError('RUN_NOT_FOUND');
    }
    return row;
  }

  #receipt(row: Item, digest: string): {score: number} | undefined {
    if (row.receiptDigest === undefined) return undefined;
    if (row.receiptDigest !== digest) throw new StorageError('IDEMPOTENCY_MISMATCH');
    return {score: num(row, 'receiptScore')};
  }

  /** The handler supplies validated canonical digest and normalized public name.
   * The callback verifies the bounded replay using only persisted run metadata, never client score.
   */
  async finish(id: string, ownerDigest: string, digest: string, displayName: string,
      verify: (run: IssuedRun) => number | null): Promise<{score: number}> {
    if (!isDigest(digest) || !displayName || displayName.length > 64) throw new RangeError('Invalid finish input');
    const ownerSk = ownerKey(ownerDigest);
    const key = runKey(id);
    const TableName = this.#table;
    for (let attempt = 0; attempt < 4; ++attempt) {
      const run = await this.#readRun(key, ownerDigest);
      const receipt = this.#receipt(run, digest);
      if (receipt) return receipt;
      const issued: IssuedRun = {
        id, gameId: str(run, 'gameId'), boardId: str(run, 'boardId'), rulesVersion: str(run, 'rulesVersion'),
        seed: num(run, 'seed'), expiresAtMs: num(run, 'expiresAtMs'),
      };
      if (this.#now() >= issued.expiresAtMs) throw new StorageError('RUN_EXPIRED');
      const score = verify(Object.freeze(issued));
      if (score === null || !Number.isSafeInteger(score) || score < 0) throw new StorageError('INVALID_SCORE');
      const pk = gameKey(issued.gameId, issued.boardId);
      const metaKey = {pk, sk: 'META'};
      const owner = {pk, sk: ownerSk};
      const [meta, best] = await Promise.all([this.#get(metaKey), this.#get(owner)]);
      const current = meta ? str(meta, 'seqNum') : emptySequence;
      const next = nextSequence(current);
      const now = this.#now();
      if (now >= issued.expiresAtMs) {
        const recovered = this.#receipt(await this.#readRun(key, ownerDigest), digest);
        if (recovered) return recovered;
        throw new StorageError('RUN_EXPIRED');
      }
      const TransactItems: TxItem[] = [
        {Update: {TableName, Key: key,
          ConditionExpression: 'ownerDigest = :owner AND expiresAtMs = :expiry AND expiresAtMs > :now AND attribute_not_exists(receiptDigest)',
          UpdateExpression: 'SET receiptDigest = :digest, receiptScore = :score',
          ExpressionAttributeValues: {':owner': ownerDigest, ':expiry': issued.expiresAtMs, ':now': now,
            ':digest': digest, ':score': score}}},
        {Put: {TableName, Item: {...metaKey, seqNum: next},
          ConditionExpression: meta ? 'seqNum = :current' : absent,
          ...(meta && {ExpressionAttributeValues: {':current': current}})}},
      ];
      const old = best && str(best, 'rankSk');
      if (old !== undefined && !/^RANK#[0-9]{16}#[0-9]{24}$/.test(old)) throw new Error('Malformed rank pointer');
      const ownerCondition: Condition = old !== undefined ?
        {ConditionExpression: 'rankSk = :old', ExpressionAttributeValues: {':old': old}} :
        {ConditionExpression: absent};
      if (!best || score > num(best, 'bestScore')) {
        const sk = rankKey(score, next);
        TransactItems.push(
          {Put: {TableName, Item: {...owner, bestScore: score, rankSk: sk}, ...ownerCondition}},
          {Put: {TableName, Item: {pk, sk, displayName, publicScore: score}, ConditionExpression: absent}},
        );
        if (old !== undefined) TransactItems.push({Delete: {TableName, Key: {pk, sk: old}, ConditionExpression: exists}});
      } else {
        TransactItems.push({ConditionCheck: {TableName, Key: owner, ...ownerCondition}});
      }

      try {
        await this.#client.transactWrite({TransactItems, ClientRequestToken: randomUUID()});
        return {score};
      } catch (error) {
        if (!retryable(error)) throw error;
        const recovered = this.#receipt(await this.#readRun(key, ownerDigest), digest);
        if (recovered) return recovered;
        if (attempt === 3) throw new StorageError('RETRY_LATER');
        await this.#backoff(attempt);
      }
    }
    throw new StorageError('RETRY_LATER');
  }

  async top20(gameId: string, boardId: string) {
    const rows = await this.#client.query({
      TableName: this.#table, ConsistentRead: true, ScanIndexForward: true, Limit: 20,
      KeyConditionExpression: 'pk = :board AND begins_with(sk, :prefix)',
      ExpressionAttributeValues: {':board': gameKey(gameId, boardId), ':prefix': 'RANK#'},
      ProjectionExpression: 'displayName, publicScore',
    });
    return (rows.Items ?? []).slice(0, 20).map((row, index) =>
      ({rank: index + 1, displayName: str(row, 'displayName'), score: num(row, 'publicScore')}));
  }
}
