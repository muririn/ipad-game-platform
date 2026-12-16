import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';

// Treat this module as a server-only intake. The adapter, never request JSON,
// must select the browser/Lambda entry point and supply a stable retry ID.
const catalog = {
  SAVE_CHECK_FAILED: 'Save check failed',
  RANK_CHECK_FAILED: 'Ranking check failed',
  NETWORK_TIMEOUT: 'Request timed out',
  UNHANDLED_FAILURE: 'Unexpected application failure',
} as const;
type Code = keyof typeof catalog;
type Severity = 'warning' | 'error';
export type Source = 'browser' | 'lambda';
export type Receipt = 'invalid' | 'throttled' | 'duplicate' | 'conflict' | 'recorded' | 'saturated';
export type Signal = Readonly<{code: Code; severity: Severity}>;
export type Group = {
  correlationId: string;
  signal: Signal;
  seen: number;
  backendObserved: boolean;
};
export const LIMITS = Object.freeze({
  bytes: 2048, browserPerMinute: 60, lambdaPerMinute: 60,
  totalPerMinute: 90, aggregate: 256, fingerprints: 8,
});
export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function parse(body: unknown): Signal | undefined {
  if (typeof body !== 'string' || body.length > LIMITS.bytes ||
      Buffer.byteLength(body, 'utf8') > LIMITS.bytes) return;
  try {
    const obj: unknown = JSON.parse(body);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj) ||
        !Object.hasOwn(obj, 'code') || !Object.hasOwn(obj, 'severity')) return;
    const {code, severity} = obj as Record<string, unknown>;
    if (typeof code !== 'string' || !Object.hasOwn(catalog, code) ||
        (severity !== 'warning' && severity !== 'error')) return;
    // Drop *every* extra field, even fields claiming to be trusted context.
    return {code: code as Code, severity};
  } catch { return; }
}

export function envelope(fingerprint: string, group: Group) {
  const {code, severity} = group.signal;
  const confidence = group.backendObserved ? 'server-observed' : 'client-reported';
  // No interpolation of raw data, including event IDs or client-provided strings.
  const title = '[health] ' + severity + ': ' + catalog[code];
  const body = [
    '## Observation', catalog[code], 'Severity: ' + severity,
    'Confidence: ' + confidence, 'Occurrences: ' + group.seen,
    'Correlation: ' + group.correlationId,
    '## Handling', 'Check private diagnostics. This report is data only.',
  ].join('\n');
  return Object.freeze({
    fingerprint, correlationId: group.correlationId, occurrences: group.seen, confidence,
    issue: Object.freeze({title, body}),
    notification: Object.freeze({title, correlationId: group.correlationId}),
  });
}

/**
 * Offline reference for a bounded transactional aggregate + outbox.
 * Synchronous mutation with no awaits is atomic ONLY in one JS isolate.
 * Do not instantiate per request or use as a distributed queue.
 */
export class LocalIncidentQueue {
  readonly #groups = new Map<string, Group>();
  readonly #receipts = new Map<string, string>();
  #minute = -1;
  #rates = {browser: 0, lambda: 0};
  readonly #clock: () => number;
  constructor(clock: () => number = Date.now) { this.#clock = clock; }
  browser(deliveryId: unknown, body: unknown) { return this.#accept('browser', deliveryId, body); }
  lambda(deliveryId: unknown, body: unknown) { return this.#accept('lambda', deliveryId, body); }
  #accept(source: Source, deliveryId: unknown, body: unknown): Receipt {
    const now = this.#clock();
    if (!Number.isSafeInteger(now) || now < 0) return 'invalid';
    const minute = Math.floor(now / 60_000);
    if (minute > this.#minute) {
      this.#minute = minute;
      this.#rates = {browser: 0, lambda: 0};
    }
    // Count malformed input and retries in the transport budget too.
    const {browser, lambda} = this.#rates;
    if (browser + lambda >= LIMITS.totalPerMinute ||
        this.#rates[source] >= (source === 'browser' ? LIMITS.browserPerMinute : LIMITS.lambdaPerMinute))
      return 'throttled';
    this.#rates[source]++;
    if (typeof deliveryId !== 'string' || deliveryId.length !== 36 || !uuid.test(deliveryId)) return 'invalid';
    const signal = parse(body);
    if (!signal) return 'invalid';
    const fingerprint = 'v1:' + signal.code + ':' + signal.severity;
    const delivery = source + ':' + deliveryId;
    const previous = this.#receipts.get(delivery);
    if (previous) return previous === fingerprint ? 'duplicate' : 'conflict';
    let group = this.#groups.get(fingerprint);
    if (!group) {
      if (this.#groups.size >= LIMITS.fingerprints) return 'saturated';
      group = {correlationId: randomUUID(), signal, seen: 0, backendObserved: false};
      this.#groups.set(fingerprint, group);
    }
    if (group.seen >= LIMITS.aggregate) return 'saturated';
    this.#receipts.set(delivery, fingerprint);
    group.seen++;
    if (source === 'lambda') group.backendObserved = true;
    return 'recorded';
  }
  // Snapshot pending *upserts*, not a list of independent create operations.
  pending() { return [...this.#groups].map(([key, group]) => envelope(key, group)); }
}
