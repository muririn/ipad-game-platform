import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { GetCommand, TransactWriteCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { SaveError, type JsonValue, type SaveRecord, type SaveStore } from '../ipad-f05/save-service.ts';

type Scope = Parameters<SaveStore['get']>[0];
type Command = Parameters<SaveStore['put']>[1];
type Row = Record<string, unknown>;
type Key = { PK: string; SK: string };
const DAY_SECONDS = 86400;
const slug = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export class SaveUnavailable extends Error {
  constructor() { super('Save store is unavailable'); this.name = 'SaveUnavailable'; }
}

function partition({ownerId, gameId}: Scope): string {
  if (!slug.test(ownerId) || !slug.test(gameId)) throw new SaveError('BAD_REQUEST', 'Invalid save scope');
  return 'SAVE#' + ownerId + '#GAME#' + gameId;
}

function validRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function restore(item: Row): SaveRecord {
  if (!validRevision(item.revision) || typeof item.snapshot !== 'string' ||
      Buffer.byteLength(item.snapshot, 'utf8') > 32768) throw new SaveUnavailable();
  try { return {revision: item.revision, payload: JSON.parse(item.snapshot) as JsonValue}; }
  catch { throw new SaveUnavailable(); }
}

/**
 * Private backend adapter. Route all untrusted payloads through SaveService first;
 * derive ownerId from verified identity. Never pass caller-chosen table names.
 */
export class DynamoSaveStore implements SaveStore {
  readonly #client: Pick<DynamoDBDocumentClient, 'send'>;
  readonly #table: string;
  readonly #now: () => number;
  readonly #timeout: number;

  constructor(client: Pick<DynamoDBDocumentClient, 'send'>, table: string, now = Date.now, timeoutMs = 4000) {
    if (!/^[A-Za-z0-9_.-]{3,255}$/.test(table) || !Number.isInteger(timeoutMs) ||
        timeoutMs < 1 || timeoutMs > 4000) throw new TypeError('Invalid durable save configuration');
    this.#client = client;
    this.#table = table;
    this.#now = now;
    this.#timeout = timeoutMs;
  }

  async #bounded<T>(signal: AbortSignal, fn: (abortSignal: AbortSignal) => Promise<T>): Promise<T> {
    const local = new AbortController();
    const combined = AbortSignal.any([signal, local.signal]);
    combined.throwIfAborted();
    const timer = setTimeout(() => local.abort(), 2000);
    let onAbort: () => void = () => {};
    try {
      const stop = new Promise<never>((_, reject) => {
        onAbort = () => reject(new SaveUnavailable());
        combined.addEventListener('abort', onAbort, {once:true});
      });
      return await Promise.race([stop, fn(combined)]);
    } finally {
      clearTimeout(timer);
      combined.removeEventListener('abort', onAbort);
    }
  }

  async #read(Key: Key, signal: AbortSignal): Promise<Row | undefined> {
    try {
      const {Item} = await this.#bounded(signal, abortSignal => this.#client.send(
        new GetCommand({TableName: this.#table, Key, ConsistentRead:true}), {abortSignal}));
      if (Item && (Item.PK !== Key.PK || Item.SK !== Key.SK)) throw new SaveUnavailable();
      return Item;
    } catch { throw new SaveUnavailable(); }
  }

  async get(key: Scope): Promise<SaveRecord | null> {
    const saved = await this.#read({PK:partition(key), SK:'CURRENT'}, AbortSignal.timeout(this.#timeout));
    return saved ? restore(saved) : null;
  }

  async put(key: Scope, command: Command): Promise<SaveRecord> {
    const signal = AbortSignal.timeout(this.#timeout);
    const PK = partition(key);
    const {expectedRevision, requestId, fingerprint} = command;
    const revision = expectedRevision + 1;
    const snapshot = JSON.stringify(command.payload);
    if (!validRevision(revision) || !/^[A-Za-z0-9][A-Za-z0-9_-]{7,95}$/.test(requestId) ||
        typeof snapshot !== 'string' || Buffer.byteLength(snapshot, 'utf8') > 32768) {
      throw new SaveError('BAD_REQUEST', 'Invalid save command');
    }
    const digest = createHash('sha256').update(fingerprint).digest('hex');
    const receipt = {PK, SK:'ACK#' + requestId};
    const current = {PK, SK:'CURRENT'};
    const item = {...current, revision, snapshot};
    const purgeAtSec = Math.floor(this.#now() / 1000) + DAY_SECONDS;
    const write = new TransactWriteCommand({TransactItems:[
      {Put:{TableName:this.#table, Item:item, ...(expectedRevision === 0
        ? {ConditionExpression:'attribute_not_exists(PK)'}
        : {ConditionExpression:'#rev = :prev', ExpressionAttributeNames:{'#rev':'revision'},
           ExpressionAttributeValues:{':prev':expectedRevision}})}},
      {Put:{TableName:this.#table, Item:{...receipt, revision, digest, purgeAtSec},
            ConditionExpression:'attribute_not_exists(PK)'}},
    ]});
    try {
      await this.#bounded(signal, abortSignal => this.#client.send(write, {abortSignal}));
      return restore(item);
    } catch (failure) {
      // A successful transaction can still lose its response. Resolve with a strong read,
      // never by issuing another write or interpreting a timeout as a conflict.
      const resolveReceipt = (accepted: Row) => {
        if (!validRevision(accepted.revision) || typeof accepted.digest !== 'string' ||
            !/^[a-f0-9]{64}$/.test(accepted.digest)) throw new SaveUnavailable();
        if (accepted.digest !== digest) {
          throw new SaveError('IDEMPOTENCY_MISMATCH', 'Request ID already used with different contents');
        }
        if (accepted.revision !== revision) throw new SaveUnavailable();
        return restore(item);
      };
      const accepted = await this.#read(receipt, signal);
      if (accepted) return resolveReceipt(accepted);
      if (failure instanceof Error && failure.name === 'TransactionCanceledException') {
        const state = await this.#read(current, signal);
        if (state && !validRevision(state.revision)) throw new SaveUnavailable();
        if ((state?.revision ?? 0) !== expectedRevision) {
          // The winner may have committed *between* the first receipt read and
          // CURRENT. A final receipt read distinguishes this duplicate from a stale writer.
          const concurrent = await this.#read(receipt, signal);
          if (concurrent) return resolveReceipt(concurrent);
          throw new SaveError('CONFLICT', 'Save has changed; fetch the latest revision');
        }
      }
      throw new SaveUnavailable();
    }
  }
}
