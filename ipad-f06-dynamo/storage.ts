import { randomUUID } from 'node:crypto';
import { emptySequence, gameKey, nextSequence, ownerKey, rankKey, runKey } from './keys.ts';

type Key = {PK: string; SK: string};
export const SCORE_RANK_INDEX = "ScoreRankingV1";
export const SCORE_DEADLINE_MS = 4_000;
type Item = Record<string, string | number>;
type Named = {TableName: string};
type Condition = {ConditionExpression: string; ExpressionAttributeValues?: Item};
type TxItem =
  | {Put: Named & Condition & {Item: Item}}
  | {Update: Named & Condition & {Key: Key; UpdateExpression: string}};
type QueryInput = Named & {
  IndexName: typeof SCORE_RANK_INDEX; ConsistentRead: false; ScanIndexForward: true; Limit: number;
  KeyConditionExpression: string; ExpressionAttributeValues: Item; ProjectionExpression: string;
};

/** Map these document-shaped methods to SDK GetCommand, PutCommand, TransactWriteCommand and QueryCommand. */
export interface DocumentPort {
  get(input: Named & {Key: Key; ConsistentRead: true}, signal?: AbortSignal): Promise<{Item?: Item}>;
  put(input: Named & Condition & {Item: Item}, signal?: AbortSignal): Promise<unknown>;
  transactWrite(input: {TransactItems: TxItem[]; ClientRequestToken: string}, signal?: AbortSignal): Promise<unknown>;
  query(input: QueryInput, signal?: AbortSignal): Promise<{Items?: Item[]}>;
}

export type IssuedRun = Readonly<{
  id: string; gameId: string; boardId: string; rulesVersion: string;
  seed: number; expiresAtMs: number;
}>;
type Failure = 'RUN_NOT_FOUND' | 'RUN_EXPIRED' | 'IDEMPOTENCY_MISMATCH' | 'INVALID_SCORE' | 'RETRY_LATER' | 'RANKING_UNAVAILABLE';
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
const absent = 'attribute_not_exists(PK)';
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
  readonly #deadlineMs: number;
  readonly #backoff: (attempt: number) => Promise<void>;

  constructor(client: DocumentPort, table: string, now = Date.now,
      backoff = (attempt: number) => new Promise<void>(resolve =>
        setTimeout(resolve, 8 * 2 ** attempt + Math.random() * 10)),
      deadlineMs = SCORE_DEADLINE_MS) {
    if (!Number.isInteger(deadlineMs) || deadlineMs <= 0 || deadlineMs > SCORE_DEADLINE_MS) throw new RangeError("Invalid score deadline");
    this.#deadlineMs = deadlineMs;
    this.#client = client;
    this.#table = table;
    this.#now = now;
    this.#backoff = backoff;
  }

  async #deadline<T>(work: (signal: AbortSignal, guard: () => void) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    const expireAt = performance.now() + this.#deadlineMs;
    const guard = () => {
      if (performance.now() >= expireAt && !controller.signal.aborted) controller.abort(new StorageError('RETRY_LATER'));
      controller.signal.throwIfAborted();
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const error = new StorageError('RETRY_LATER');
        controller.abort(error);
        reject(error);
      }, this.#deadlineMs);
    });
    try { return await Promise.race([work(controller.signal, guard), expired]); }
    catch (error) { if (controller.signal.aborted) throw controller.signal.reason; throw error; }
    finally { clearTimeout(timer); }
  }

  async #get(Key: Key, signal: AbortSignal) {
    signal.throwIfAborted();
    return (await this.#client.get({TableName: this.#table, Key, ConsistentRead: true}, signal)).Item;
  }

  async issue(run: IssuedRun, ownerDigest: string, retentionMs = 86_400_000): Promise<void> {
    ownerKey(ownerDigest);
    gameKey(run.gameId, run.boardId);
    if (!Number.isSafeInteger(run.expiresAtMs) || run.expiresAtMs <= this.#now() ||
        !Number.isSafeInteger(retentionMs) || retentionMs <= 0 ||
        !Number.isSafeInteger(run.expiresAtMs + retentionMs) ||
        !Number.isInteger(run.seed) || run.seed < 0 || run.seed > 0xffffffff ||
        !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(run.rulesVersion)) throw new RangeError('Invalid issued run');
    await this.#deadline(signal => this.#client.put({
      TableName: this.#table, ConditionExpression: absent,
      Item: {...runKey(run.id), gameId: run.gameId, boardId: run.boardId, rulesVersion: run.rulesVersion,
        seed: run.seed, expiresAtMs: run.expiresAtMs, ownerDigest, purgeAtSec: Math.ceil((run.expiresAtMs + retentionMs) / 1000)},
    }, signal));
  }

  async #readRun(key: Key, ownerDigest: string, signal: AbortSignal): Promise<Item> {
    const row = await this.#get(key, signal);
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
    return this.#deadline((signal, guard) => this.#finish(id, ownerDigest, digest, displayName, verify, signal, guard));
  }

  async #finish(id: string, ownerDigest: string, digest: string, displayName: string,
      verify: (run: IssuedRun) => number | null, signal: AbortSignal, guard: () => void): Promise<{score: number}> {
    const ownerSk = ownerKey(ownerDigest);
    const key = runKey(id);
    const TableName = this.#table;
    for (let attempt = 0; attempt < 4; ++attempt) {
      guard();
      const run = await this.#readRun(key, ownerDigest, signal);
      const receipt = this.#receipt(run, digest);
      if (receipt) return receipt;
      const issued: IssuedRun = {
        id, gameId: str(run, 'gameId'), boardId: str(run, 'boardId'), rulesVersion: str(run, 'rulesVersion'),
        seed: num(run, 'seed'), expiresAtMs: num(run, 'expiresAtMs'),
      };
      if (this.#now() >= issued.expiresAtMs) throw new StorageError('RUN_EXPIRED');
      const score = verify(Object.freeze(issued));
      guard();
      if (score === null || !Number.isSafeInteger(score) || score < 0) throw new StorageError('INVALID_SCORE');
      const PK = gameKey(issued.gameId, issued.boardId);
      const metaKey = {PK, SK: 'META'};
      const owner = {PK, SK: ownerSk};
      const [meta, best] = await Promise.all([this.#get(metaKey, signal), this.#get(owner, signal)]);
      const current = meta ? str(meta, 'seqNum') : emptySequence;
      const next = nextSequence(current);
      const now = this.#now();
      if (now >= issued.expiresAtMs) {
        const recovered = this.#receipt(await this.#readRun(key, ownerDigest, signal), digest);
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
      const old = best && str(best, 'RankSK');
      if (old !== undefined && !/^RANK#[0-9]{16}#[0-9]{24}$/.test(old)) throw new Error('Malformed rank pointer');
      const ownerCondition: Condition = old !== undefined ?
        {ConditionExpression: 'RankSK = :old', ExpressionAttributeValues: {':old': old}} :
        {ConditionExpression: absent};
      const bestScore = best ? num(best, 'bestScore') : undefined;
      if (bestScore === undefined || score > bestScore) {
        const RankSK = rankKey(score, next);
        // One stable owner item. DynamoDB updates its sparse ranking index automatically.
        TransactItems.push({Put: {TableName,
          Item: {...owner, bestScore: score, RankPK: PK, RankSK, displayName, publicScore: score},
          ...ownerCondition,
        }});
      } else {
        // Preserve the owner-row CAS without the disallowed ConditionCheckItem action.
        // This writes the exact same non-indexed attribute only if both values still match.
        if (old === undefined) throw new Error('Missing rank pointer');
        TransactItems.push({Update: {TableName, Key: owner,
          ConditionExpression: 'RankSK = :old AND bestScore = :best',
          UpdateExpression: 'SET bestScore = :best',
          ExpressionAttributeValues: {':old': old, ':best': bestScore},
        }});
      }

      try {
        guard();
        await this.#client.transactWrite({TransactItems, ClientRequestToken: randomUUID()}, signal);
        return {score};
      } catch (error) {
        guard();
        if (!retryable(error)) throw error;
        const recovered = this.#receipt(await this.#readRun(key, ownerDigest, signal), digest);
        if (recovered) return recovered;
        if (attempt === 3) throw new StorageError('RETRY_LATER');
        await this.#backoff(attempt);
      }
    }
    throw new StorageError('RETRY_LATER');
  }

  async assertRankingReady(gameId: string, boardId: string): Promise<void> {
    await this.#queryRanking(gameId, boardId, 1);
  }

  async #queryRanking(gameId: string, boardId: string, limit: number) {
    const board = gameKey(gameId, boardId);
    try {
      return await this.#deadline(signal => this.#client.query({
        TableName: this.#table, IndexName: SCORE_RANK_INDEX, ConsistentRead: false, ScanIndexForward: true, Limit: limit,
        KeyConditionExpression: 'RankPK = :board AND begins_with(RankSK, :prefix)',
        ExpressionAttributeValues: {':board': board, ':prefix': 'RANK#'},
        ProjectionExpression: 'displayName, publicScore',
      }, signal));
    } catch (error) {
      if (error instanceof Error && (error.name === 'ResourceNotFoundException' ||
          (error.name === 'ValidationException' && /(?:does not have the specified index|backfilling global secondary index)/i.test(error.message)))) {
        throw new StorageError('RANKING_UNAVAILABLE');
      }
      throw error;
    }
  }

  async top20(gameId: string, boardId: string) {
    const rows = await this.#queryRanking(gameId, boardId, 20);
    return (rows.Items ?? []).slice(0, 20).map((row, index) => {
      if (!row || typeof row.displayName !== 'string' || !row.displayName.trim() ||
          typeof row.publicScore !== 'number' || !Number.isSafeInteger(row.publicScore) || row.publicScore < 0)
        throw new StorageError('RANKING_UNAVAILABLE');
      return {rank: index + 1, displayName: row.displayName, score: row.publicScore};
    });
  }
}
