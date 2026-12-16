import { createHash, randomBytes } from 'node:crypto';
import type { DocumentPort } from '../../ipad-f06-dynamo/storage.ts';

type Port = Pick<DocumentPort, 'get' | 'put'>;
const issuerPattern = /^https:\/\/cognito-idp\.ap-northeast-1\.amazonaws\.com\/ap-northeast-1_[A-Za-z0-9]+$/;
const tablePattern = /^[A-Za-z0-9_.-]{3,255}$/;
const ownerPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const identityPattern = /^[0-9a-f]{64}$/;
const SK = 'OWNER_MAP_V1';
const mayHaveCommitted = new Set([
  'ConditionalCheckFailedException', 'TimeoutError', 'NetworkingError', 'InternalServerError',
  'ServiceUnavailable', 'ThrottlingException', 'ProvisionedThroughputExceededException', 'RequestLimitExceeded',
]);

export class DirectoryUnavailable extends Error {
  readonly code = 'RETRY_LATER';
  constructor() { super('Score owner mapping unavailable'); this.name = 'DirectoryUnavailable'; }
}

/** Proposal only. Take owner exclusively from the verified API Gateway principal. */
export class ScoreOwnerDirectory {
  readonly #client: Port;
  readonly #table: string;
  readonly #issuer: string;
  constructor(client: Port, table: string, issuer: string) {
    if (!tablePattern.test(table) || !issuerPattern.test(issuer)) throw new Error('Invalid score identity configuration');
    this.#client = client;
    this.#table = table;
    this.#issuer = issuer;
  }

  private async withBudget<T>(parent: AbortSignal, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const budget = AbortSignal.timeout(1500);
    try { return await work(AbortSignal.any([parent,budget])); }
    catch (error) {
      parent.throwIfAborted();
      if (budget.aborted) throw new DirectoryUnavailable();
      throw error;
    }
  }

  private key(owner: string) {
    if (!ownerPattern.test(owner)) throw new Error('Invalid verified owner identifier');
    const lookup = createHash('sha256').update('score-owner-lookup-v1\0').update(this.#issuer).update('\0').update(owner).digest('hex');
    return {PK:'SCORE#IDENTITY#V1#' + lookup, SK};
  }

  private async get(Key: {PK:string;SK:string}, signal: AbortSignal) {
    signal.throwIfAborted();
    const {Item} = await this.#client.get({TableName:this.#table,Key,ConsistentRead:true},signal);
    signal.throwIfAborted();
    if (Item === undefined) return null;
    if (Object.keys(Item).length !== 3 || Item.PK !== Key.PK || Item.SK !== Key.SK ||
        typeof Item.opaqueId !== 'string' || !identityPattern.test(Item.opaqueId)) {
      throw new DirectoryUnavailable();
    }
    return Item.opaqueId;
  }

  /** Finish reads only. Missing mapping is indistinguishable from a missing/foreign run. */
  lookup(owner: string, signal: AbortSignal) {
    return this.withBudget(signal, abort => this.get(this.key(owner),abort));
  }

  /** Call only on authenticated run start; Dynamo atomically selects the one durable ID. */
  getOrCreate(owner: string, parent: AbortSignal): Promise<string> {
    return this.withBudget(parent, signal => this.prepare(owner,signal));
  }

  private async prepare(owner: string, signal: AbortSignal): Promise<string> {
    const key = this.key(owner);
    const found = await this.get(key, signal);
    if (found !== null) return found;
    const generated = randomBytes(32).toString('hex');
    try {
      signal.throwIfAborted();
      await this.#client.put({TableName:this.#table, Item:{...key,opaqueId:generated},
        ConditionExpression:'attribute_not_exists(PK)'},signal);
      signal.throwIfAborted();
      return generated;
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof Error) || !mayHaveCommitted.has(error.name)) throw error;
      const recovered = await this.get(key,signal);
      if (recovered === null) throw new DirectoryUnavailable();
      return recovered;
    }
  }
}
