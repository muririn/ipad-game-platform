# Offline incident durability reference

Node.js 24.24+ (built-in `node:sqlite`, including the lock timeout option).
No new dependencies, AWS, external accounts, network, or workflow credentials.
The existing TypeScript 6 / Vitest setup runs type and runtime checks from
`durable.test.ts`. Run the runtime cases by themselves with
`node --test quality/incident-domain/durable.node-spec.mjs`.

`DurableIncidentQueue` is a working SQLite reference on a single machine with
a persistent local filesystem (WAL + synchronous FULL). Independent processes
must use the same database file. Do not use Lambda's local filesystem as a
production shared store. The database path and its WAL should be private to
the worker; never archive them in a public repo. Deleting the files loses
receipts, creation reservations, and issue links.

- One `BEGIN IMMEDIATE` transaction records a SHA-256 digest of the transport-
  supplied UUIDv4, advances the corresponding aggregate, and makes that
  generation eligible in the logical outbox. Any storage error rolls back all
  three writes; rate counters are also durable and global to this file.
- `claim()` issues a 30-second lease with a random token and captures an
  immutable payload generation. `acknowledge()` requires that exact active
  lease plus a linked issue, and acknowledges only the claimed generation.
  A later event remains pending. A failed worker can `release()` with backoff
  so another fingerprint can advance; an abandoned claim expires. An older
  worker cannot acknowledge, release, or reconcile after expiry. The persisted
  clock watermark prevents backward clock movement from reviving leases.
- An integration must look up the **exact** correlation within the configured
  repository, validate the app identity, and verify completeness before
  supplying reconciliation results. A single verified matching issue is
  linked; a mismatched, incomplete, or ambiguous scan permits no create.
  When no issue is found, the database returns `create-once` at most once per
  fingerprint, and records that reservation before returning. **A future
  caller must call create at most once on that grant; never retry the POST.**
  On success, link by a verified result. On timeout or crash, search again;
  even repeated empty searches do not re-grant a create. This favors avoiding
  duplicate public issues over automatic recovery after an ambiguous outcome.
  A crash before the POST can leave a pending group which only a separately
  designed operator procedure can unblock. This version has no force reset.
- The store does not retry external actions, update a public issue body, send a
  notification, or run remediation. The lease fences database operations only.
  Adapter-level acknowledgement tracks a linked issue, not notification
  delivery. Any external update/notification that cannot verify a stable
  idempotency key needs its own state machine before being enabled.
- No TTL or eviction is defined: 8 fingerprints, 256 accepted receipts per
  fingerprint, existing rate limits. After saturation, this store refuses new
  receipts instead of losing deduplication state; production needs an
  explicitly designed retention and saturation alert plan. Never clear the
  outbox or a creation reservation to reschedule a failed task.

AWS remains a separate adapter story: port the same conditional writes and
reconciliation semantics to a shared store, prove failure/interleaving behavior
against its exact consistency model, configure request-size throttling at the
boundary, and enforce least-privilege publication permissions. Credentials,
external publishing, and automatic changes are intentionally not part of this
offline patch.
