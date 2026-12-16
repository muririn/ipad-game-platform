import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { envelope, LIMITS, parse, uuid, type Receipt, type Signal, type Source } from './incident.ts';

const LEASE_MS = 30_000;
type DbGroup = {
  fingerprint: string; correlation: string; code: Signal['code']; severity: Signal['severity'];
  generation: number; delivered: number; backend: number; lease: string | null;
  leaseGeneration: number | null; leaseUntil: number | null; createReserved: number; issue: number | null;
};
export type Claim = Readonly<{
  generation: number;
  token: string;
  payload: ReturnType<typeof envelope>;
}>;
// The caller must provide complete results for one configured repository and
// verify that the issuer is the configured application before setting managed.
export type Reconciliation = Readonly<{
  complete: boolean;
  matches: ReadonlyArray<Readonly<{ number: number; correlation: string; managed: boolean }>>;
}>;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS intake_clock (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  instant INTEGER NOT NULL,
  minute INTEGER NOT NULL,
  browser INTEGER NOT NULL,
  lambda INTEGER NOT NULL
) STRICT;
INSERT OR IGNORE INTO intake_clock VALUES (1, 0, -1, 0, 0);
CREATE TABLE IF NOT EXISTS groups (
  fingerprint TEXT PRIMARY KEY,
  correlation TEXT UNIQUE NOT NULL,
  code TEXT NOT NULL,
  severity TEXT NOT NULL,
  generation INTEGER NOT NULL CHECK(generation BETWEEN 1 AND ${LIMITS.aggregate}),
  delivered INTEGER NOT NULL DEFAULT 0 CHECK(delivered BETWEEN 0 AND generation),
  backend INTEGER NOT NULL CHECK(backend IN (0,1)),
  lease TEXT,
  leaseGeneration INTEGER,
  leaseUntil INTEGER,
  nextAttempt INTEGER NOT NULL DEFAULT 0,
  createReserved INTEGER NOT NULL DEFAULT 0 CHECK(createReserved IN (0,1)),
  issue INTEGER UNIQUE
) STRICT;
CREATE TABLE IF NOT EXISTS receipts (
  digest TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL REFERENCES groups(fingerprint)
) STRICT;
`;

/** SQLite reference implementation; never use an ephemeral Lambda filesystem for shared production state. */
export class DurableIncidentQueue {
  readonly #db: DatabaseSync;
  readonly #clock: () => number;

  constructor(filename: string, clock: () => number = Date.now) {
    this.#clock = clock;
    this.#db = new DatabaseSync(filename, { timeout: 5_000, enableForeignKeyConstraints: true });
    try {
      this.#db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
      this.#db.exec(SCHEMA);
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  close() { this.#db.close(); }

  #transaction<T>(run: () => T) {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const result = run();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  // Keep logical time from stepping backward across process restart or separate callers.
  #now() {
    const actual = this.#clock();
    if (!Number.isSafeInteger(actual) || actual < 0 || actual > Number.MAX_SAFE_INTEGER - LEASE_MS) return;
    const row = this.#db.prepare('SELECT instant FROM intake_clock WHERE singleton=1').get() as { instant: number };
    const now = Math.max(actual, row.instant);
    if (now > row.instant) this.#db.prepare('UPDATE intake_clock SET instant=? WHERE singleton=1').run(now);
    return now;
  }

  browser(deliveryId: unknown, body: unknown) { return this.#accept('browser', deliveryId, body); }
  lambda(deliveryId: unknown, body: unknown) { return this.#accept('lambda', deliveryId, body); }

  #accept(source: Source, deliveryId: unknown, body: unknown): Receipt {
    return this.#transaction(() => {
      const now = this.#now();
      if (now === undefined) return 'invalid';
      const minute = Math.floor(now / 60_000);
      const rates = this.#db.prepare('SELECT minute,browser,lambda FROM intake_clock WHERE singleton=1').get() as { minute: number; browser: number; lambda: number };
      if (rates.minute < minute) {
        this.#db.prepare('UPDATE intake_clock SET minute=?,browser=0,lambda=0 WHERE singleton=1').run(minute);
        rates.browser = 0;
        rates.lambda = 0;
      }
      const sourceLimit = source === 'browser' ? LIMITS.browserPerMinute : LIMITS.lambdaPerMinute;
      if (rates.browser + rates.lambda >= LIMITS.totalPerMinute || rates[source] >= sourceLimit) return 'throttled';
      this.#db.prepare('UPDATE intake_clock SET browser=?,lambda=? WHERE singleton=1')
        .run(rates.browser + Number(source === 'browser'), rates.lambda + Number(source === 'lambda'));
      if (typeof deliveryId !== 'string' || deliveryId.length !== 36 || !uuid.test(deliveryId)) return 'invalid';
      const signal = parse(body);
      if (!signal) return 'invalid';
      const fingerprint = 'v1:' + signal.code + ':' + signal.severity;
      const digest = createHash('sha256').update(source + ':' + deliveryId).digest('hex');
      const previous = this.#db.prepare('SELECT fingerprint FROM receipts WHERE digest=?').get(digest);
      if (previous) return previous.fingerprint === fingerprint ? 'duplicate' : 'conflict';

      const group = this.#db.prepare('SELECT generation FROM groups WHERE fingerprint=?').get(fingerprint);
      if (!group) {
        const size = this.#db.prepare('SELECT COUNT(*) AS size FROM groups').get() as { size: number };
        if (size.size >= LIMITS.fingerprints) return 'saturated';
        this.#db.prepare('INSERT INTO groups (fingerprint,correlation,code,severity,generation,backend) VALUES (?,?,?,?,1,?)')
          .run(fingerprint, randomUUID(), signal.code, signal.severity, Number(source === 'lambda'));
      } else {
        if (Number(group.generation) >= LIMITS.aggregate) return 'saturated';
        this.#db.prepare('UPDATE groups SET generation=generation+1,backend=MAX(backend,?) WHERE fingerprint=?')
          .run(Number(source === 'lambda'), fingerprint);
      }
      this.#db.prepare('INSERT INTO receipts (digest,fingerprint) VALUES (?,?)').run(digest, fingerprint);
      return 'recorded';
    });
  }

  claim(): Claim | undefined {
    return this.#transaction(() => {
      const now = this.#now();
      if (now === undefined) return;
      const group = this.#db.prepare(`
        SELECT * FROM groups WHERE delivered < generation AND nextAttempt <= ? AND (leaseUntil IS NULL OR leaseUntil <= ?)
        ORDER BY fingerprint LIMIT 1
      `).get(now, now) as DbGroup | undefined;
      if (!group) return;
      const token = randomUUID();
      this.#db.prepare('UPDATE groups SET lease=?,leaseGeneration=?,leaseUntil=? WHERE fingerprint=?')
        .run(token, group.generation, now + LEASE_MS, group.fingerprint);
      return Object.freeze({
        generation: group.generation, token,
        payload: envelope(group.fingerprint, {
          correlationId: group.correlation, signal: { code: group.code, severity: group.severity },
          seen: group.generation, backendObserved: Boolean(group.backend),
        }),
      });
    });
  }

  #active(claim: Claim) {
    const now = this.#now();
    if (now === undefined) return;
    return this.#db.prepare(`
      SELECT * FROM groups WHERE fingerprint=? AND correlation=? AND lease=? AND leaseGeneration=? AND leaseUntil>?
    `).get(claim.payload.fingerprint, claim.payload.correlationId, claim.token, claim.generation, now) as DbGroup | undefined;
  }

  // Persist the right to attempt creation *before* handing it out. Once handed
  // out, this reference never grants another create, even after a crash/timeout.
  // A later worker may find and link the original issue via reconciliation.
  reconcile(claim: Claim, scan: Reconciliation):
      { state: 'stale' | 'blocked' | 'create-once' } | { state: 'linked'; issue: number } {
    return this.#transaction(() => {
      const group = this.#active(claim);
      if (!group) return { state: 'stale' };
      if (group.issue !== null) return { state: 'linked', issue: group.issue };
      if (scan.complete !== true || !Array.isArray(scan.matches) || scan.matches.length > 1)
        return { state: 'blocked' };
      const match = scan.matches[0];
      if (scan.matches.length === 1) {
        if (!match || match.managed !== true || match.correlation !== group.correlation ||
            !Number.isSafeInteger(match.number) || match.number <= 0) return { state: 'blocked' };
        const used = this.#db.prepare('SELECT 1 FROM groups WHERE issue=?').get(match.number);
        if (used) return { state: 'blocked' };
        this.#db.prepare('UPDATE groups SET issue=? WHERE fingerprint=?').run(match.number, group.fingerprint);
        return { state: 'linked', issue: match.number };
      }
      if (group.createReserved) return { state: 'blocked' };
      this.#db.prepare('UPDATE groups SET createReserved=1 WHERE fingerprint=?').run(group.fingerprint);
      return { state: 'create-once' };
    });
  }

  acknowledge(claim: Claim) {
    return this.#transaction(() => {
      const group = this.#active(claim);
      if (!group || group.issue === null || group.delivered >= claim.generation) return false;
      this.#db.prepare(`
        UPDATE groups SET delivered=?,lease=NULL,leaseGeneration=NULL,leaseUntil=NULL WHERE fingerprint=?
      `).run(claim.generation, group.fingerprint);
      return true;
    });
  }

  release(claim: Claim) {
    return this.#transaction(() => {
      const group = this.#active(claim);
      if (!group) return false;
      this.#db.prepare('UPDATE groups SET lease=NULL,leaseGeneration=NULL,leaseUntil=NULL,nextAttempt=? WHERE fingerprint=?')
        .run((this.#now() ?? 0) + LEASE_MS, group.fingerprint);
      return true;
    });
  }
}
