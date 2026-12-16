export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export interface SaveRequest {
  expectedRevision: number;
  requestId: string;
  payload: JsonValue;
}
export interface SaveRecord {
  revision: number;
  payload: JsonValue;
}
export type SaveErrorCode = 'BAD_REQUEST' | 'CONFLICT' | 'IDEMPOTENCY_MISMATCH';
export class SaveError extends Error {
  readonly code: SaveErrorCode;
  constructor(code: SaveErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = 'SaveError';
  }
}
type SaveKey = Readonly<{ ownerId: string; gameId: string }>;
type WriteCommand = Readonly<SaveRequest & { fingerprint: string }>;
/** Implement put atomically: receipt lookup, revision check, save and receipt creation.
 * Receipts are scoped by owner/game/requestId. Return independent copies from both methods.
 */
export interface SaveStore {
  get(key: SaveKey): Promise<SaveRecord | null>;
  put(key: SaveKey, command: WriteCommand): Promise<SaveRecord>;
}

const bad = (message: string): never => { throw new SaveError('BAD_REQUEST', message); };
const slug = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const requestToken = /^[A-Za-z0-9][A-Za-z0-9_-]{7,95}$/;
const bytesLimit = 32_768;
const utf8 = new TextEncoder();

function encodeString(value: string, count: { stringBytes: number }): string {
  if (value.length > bytesLimit) return bad('Save payload is too large');
  const encoded = JSON.stringify(value);
  count.stringBytes += utf8.encode(encoded).length;
  if (count.stringBytes > bytesLimit) return bad('Save payload exceeds 32 KiB');
  return encoded;
}

function canonical(value: unknown, depth: number, count: { nodes: number; stringBytes: number }): string {
  if (depth > 16 || ++count.nodes > 8192) return bad('Save payload is too complex');
  if (typeof value === 'string') return encodeString(value, count);
  if (value === null || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) {
    if (value.length > 8192) return bad('Save payload is too complex');
    const parts: string[] = [];
    for (let i = 0; i < value.length; i++) {
      if (!Object.hasOwn(value, i)) return bad('Payload must be ordinary JSON');
      parts.push(canonical(value[i], depth + 1, count));
    }
    return '[' + parts.join(',') + ']';
  }
  if (typeof value !== 'object' || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    return bad('Payload must be ordinary JSON');
  }
  const obj = value as Record<string, unknown>;
  const fields = Object.keys(obj);
  if (fields.length > 8192) return bad('Save payload is too complex');
  return '{' + fields.sort().map((key) => {
    if (key.length > 256 || key === '__proto__' || key === 'prototype' || key === 'constructor') {
      return bad('Invalid payload key');
    }
    const descriptor = Object.getOwnPropertyDescriptor(obj, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) return bad('Payload must be ordinary JSON');
    return encodeString(key, count) + ':' + canonical(descriptor.value, depth + 1, count);
  }).join(',') + '}';
}

export class SaveService {
  private readonly store: SaveStore;
  constructor(store: SaveStore) { this.store = store; }

  /** ownerId must come from verified auth, never the request body. */
  async get(ownerId: string, gameId: string): Promise<SaveRecord | null> {
    return this.store.get(this.key(ownerId, gameId));
  }

  /** expectedRevision = 0 when no save exists. Reuse requestId only on retry. */
  async put(ownerId: string, gameId: string, input: unknown): Promise<SaveRecord> {
    const key = this.key(ownerId, gameId);
    if (!input || typeof input !== 'object' || Array.isArray(input)) return bad('Invalid save request');
    const fields = Object.keys(input);
    if (fields.length !== 3 || !['expectedRevision', 'requestId', 'payload'].every((name) => fields.includes(name))) {
      return bad('Invalid save request fields');
    }
    const { expectedRevision, requestId, payload } = input as Record<string, unknown>;
    if (typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) ||
        expectedRevision < 0 || expectedRevision >= Number.MAX_SAFE_INTEGER) return bad('Invalid revision');
    if (typeof requestId !== 'string' || !requestToken.test(requestId)) return bad('Invalid requestId');
    const serialized = canonical(payload, 0, { nodes: 0, stringBytes: 0 });
    if (utf8.encode(serialized).length > bytesLimit) return bad('Save payload exceeds 32 KiB');
    return this.store.put(key, {
      expectedRevision, requestId,
      fingerprint: `${expectedRevision}:${serialized}`,
      payload: JSON.parse(serialized) as JsonValue,
    });
  }

  private key(ownerId: string, gameId: string): SaveKey {
    if (typeof ownerId !== 'string' || !slug.test(ownerId) || typeof gameId !== 'string' || !slug.test(gameId)) {
      return bad('Invalid owner or game identifier');
    }
    return { ownerId, gameId };
  }
}

/** Volatile development adapter; never use for production persistence. */
export class InMemorySaveStore implements SaveStore {
  private readonly saves = new Map<string, {
    record: SaveRecord;
    receipts: Map<string, { fingerprint: string; record: SaveRecord }>;
  }>();

  async get(key: SaveKey): Promise<SaveRecord | null> {
    const entry = this.saves.get(JSON.stringify([key.ownerId, key.gameId]));
    return entry ? structuredClone(entry.record) : null;
  }

  async put(key: SaveKey, command: WriteCommand): Promise<SaveRecord> {
    // No yield across lookup/check/write in this single-process adapter.
    const id = JSON.stringify([key.ownerId, key.gameId]);
    const entry = this.saves.get(id);
    const receipt = entry?.receipts.get(command.requestId);
    if (receipt) {
      if (receipt.fingerprint !== command.fingerprint) {
        throw new SaveError('IDEMPOTENCY_MISMATCH', 'Request ID already used with different contents');
      }
      return structuredClone(receipt.record);
    }
    if ((entry?.record.revision ?? 0) !== command.expectedRevision) {
      throw new SaveError('CONFLICT', 'Save has changed; fetch the latest revision');
    }
    const record = { revision: command.expectedRevision + 1, payload: structuredClone(command.payload) };
    const receipts = entry?.receipts ?? new Map<string, { fingerprint: string; record: SaveRecord }>();
    receipts.set(command.requestId, { fingerprint: command.fingerprint, record });
    this.saves.set(id, { record, receipts });
    return structuredClone(record);
  }
}
