# F08: AWS health reporting wire contract (offline proposal)

This is an implementation contract and executable fixture, not provisioned
IaC. It depends on the anonymous allowlist in `incident.ts` and the
reconciliation contract in `durable.ts`; Node 24 and existing TS/Vitest only.
No GitHub, AWS, email or live-account access is needed to run these checks.

## Routes and boundaries

```text
Authenticated Safari POST /api/health/report ──┐
  (same-origin, code + severity + receipt)    ├─> allowlist intake
Trusted Lambda catch blocks / AWS alarms ─────┘   → DynamoDB receipt + aggregate/outbox
  (mapped codes; private alarm channel separate)         │
EventBridge scheduled dispatcher (off by default) ───> read at most eight outbox slots
  → lease due generation ─┬─> GitHub App: bounded scan, initial issue only
                          └─> owner notifier: preconfigured private destination only
```

The GitHub/owner lanes are disabled independently. A branch workflow never
receives health-publisher credentials. Browser reports are best effort,
client-reported even when logged in; lack of a report cannot prove that an
iPad loaded. Await neither telemetry nor a remote write to render/play.
No service-worker background task: an active page may retry once with the same
client UUID within a short deadline, then drop. Reports made before login or
during a dead API route cannot use this route; use a separate fixed synthetic
health check and private AWS alarm to detect backend outages. Do not pretend
browser boot errors reach the API during an outage. Error-collector failures
must never report recursively. Lambda exception mapping and the synthetic probe
generate fixed codes, not stack traces. Reporter source is selected by the
adapter's authenticated route/function, never from body data.

Check JWT, require same-site intent, no bearer token in URL, transport size
guard at the front door and 2 KiB UTF-8 in the parser (the latter does not bound
provider invocation costs). Classify malformed requests without logging bodies,
headers, URLs, stack values or identities. Configure fixed access log fields
(status and route template, not concrete URLs or request/authorizer data) and
short log retention. Cloud-side receipt for a browser retry is a hash of source,
trusted principal namespace, and a valid UUIDv4; the principal input is never
retained. Lambda receipts are stable per logical observation (a producer can
retry only when it has kept the same ID). No raw identifiers cross the outbox.

## DynamoDB transaction and at-least-once worker

One low-volume regional table, no GSIs, eventually consistent cross-region
replication, or TTL-based correctness. Keys below represent separate items in
one project-specific partition; hot-key behavior is deliberate given the small
traffic envelope. Exact cardinality: 8 aggregate/control slots × up to 256
receipts (2,048), max eight unique Issue links, one global rate row, and up
to 24 notification reservations. Aggregate, acknowledgment, lease and dispatch
state reside on the same item. DynamoDB receipts are not a new table per hour.

1. Advance an account-wide intake meter on a single fixed item using trusted
   time watermark and condition on the last observed counters/version. Capped
   60/minute/browser, 60/minute/Lambda and 90/minute total (malformed and
   retries count); additionally stop admission after 1,000 attempts per UTC
   day, fixed item with a day watermark, no new day item. Deduct here before
   parsing. Fixed conditional attempts with bounded jitter (initial + two)
   and a short invocation deadline; respond throttled/unavailable on throttle
   or contention, never retry indefinitely. Transport controls must precede
   the first DB read, because database request spend is incurred even when
   admission refuses. Global meter outage means no intake. A successful
   admission remains consumed if the following transaction fails; conservative
   accounting is intentional.
2. Build digest/aggregate from validated code and severity only. Use a
   DynamoDB transaction with receipt Put condition `attribute_not_exists`
   and a compare-and-set on existing aggregate generation (or conditional new
   aggregate generation 1). The same mutation increments generation, sets
   backend confidence only for trusted observations, and leaves acknowledgment
   untouched; generation > acknowledgment is the logical outbox. If repeated
   IDs match another fingerprint, respond conflict; distinguish conditional
   failure from storage failure after a strongly consistent receipt read.
   Never trust a stale aggregate read without CAS. Aggregate counts all
   accepted signals, up to 256 per fingerprint. There is no TTL on receipts
   or issue link/reservation: never lose dedupe authority when saturated.
   Persisted item keys/codes must not be caller-defined. For ambiguous client
   failure, retry same receipt with bounded attempts.
3. An EventBridge rule can poll at five-minute intervals while operational,
   with exact fixed keys. A wakeup may occur more than once; the poll and all
   external permissions are off if the budget stop or operator kill switch is
   active. Use strongly consistent BatchGet of eight slots, cap any retried
   unprocessed keys, select at most two due slots per invocation, and
   acquire each lease using conditional generation + prior lease/version.
   Lease (random token, exact generation, expiry) is a persisted fence;
   include it on create reserve, reconcile, release, and acknowledgment.
   A stale wake cannot resurrect a lease or lower acknowledgment. A new
   generation arriving while processing remains eligible after old ack; a
   released lease backs off. No expensive continuous queue poll. If a later
   SQS wakeup is useful, publish **only** the canonical pointer from `wire.ts`;
   the body is a hint, never authorization. Read current DB state; if the
   supplied generation is greater than DB state drop/quarantine; stale
   generations are only allowed to wake latest pending state. Enforce fixed
   Lambda concurrency, timeouts and per-invocation work limits so backlog
   cannot fan out. EventBridge and any later DLQ carry no incoming report.
4. Keep public issue create reserve and acknowledgment version conditions as
   shown in the SQLite reference. Atomically link the aggregate and create a
   uniqueness item for the GitHub Issue number (`attribute_not_exists`, or
   accept only an identical existing fingerprint). Never run a POST twice on
   the same reservation, including HTTP client default retry. External calls
   are not fenced by DynamoDB; one-time reservation is the actual dedupe
   mechanism. A timeout/crash after reserve is not proof of failure; scan
   again to link, or leave unresolved and notify privately. A repeated empty
   scan does not authorize a second POST. Only a bounded, positively complete
   direct repository listing including closed issues and ignoring PRs can
   authorize the *first* create. If pagination changes, provider metadata is
   missing, snapshot consistency is unproven, or scan cap (4 × 100) is
   exceeded, leave create off. GitHub Search is advisory only and is not the
   negative authority. Before enabling production, establish the adapter's
   consistency/evidence checks; an initially fresh dedicated publisher with
   an audited adoption list may be safer than pretending a live list is a
   stable snapshot. Do not publicly edit counts from successive generations:
   late remote writes lack CAS; initial snapshot is sufficient.
5. Keep bounded private notification reservations keyed by an opaque
   correlation and fixed reason (initial incident, create uncertainty,
   saturation). Push only the fixed artifact in `ownerNotice`; delivery
   target comes from infrastructure, never from an event. SNS Standard
   email is not exactly once. One attempted publish per durable reservation
   rules out application retry duplicates but may miss delivery after
   ambiguity; provider duplicates remain possible. Use independent AWS alarm
   state transitions on private metrics as a backstop and surface a private
   dashboard; do not report "notified" merely for SNS acceptance. Drain only
   while under guardrails. Operator-approved recovery procedure is required
   before enabling this lane, with a test of a confirmed private recipient.

No automatic retention reset or destructive recovery. Once saturated, raise
one private capacity alarm, retain old receipts/issue links, and require a
new explicitly designed policy before accepting more groups. Budget-triggered
stop disables the schedule/publisher and avoids new telemetry writes; support
game services and save data as specified elsewhere. Monthly bill is not
hard-capped by this flow: API Gateway/Dynamo/SNS/Secrets Manager and delayed
budget data have their own costs. Measure actual gate, cap workload in
infrastructure, keep schedule disabled when idle, and validate budget math
before any enablement. Avoid NAT, long-lived servers, WAF or extra managed
resources without an explicit cost review.

## Roles and controlled activation

| Principal | Minimum proposed access | Explicitly not needed |
| --- | --- | --- |
| Authenticated browser user | Cognito JWT scope for the health route | AWS runtime credentials, table/IAM, notification routing |
| Scoped Lambda reporter | Authenticated invoke of one internal telemetry handler alias (resource policy exact known producer) | direct Dynamo queries, Secrets Manager, GitHub or SNS |
| Intake Lambda | Dynamo GetItem/transaction write permissions on only the health table/partition; log stream writes to its pre-provisioned class of log groups | runtime IAM changes, scans, GitHub credentials, SNS |
| Scheduler | Invoke only the dispatcher alias | table, GitHub secrets, SNS; target input is fixed |
| GitHub-publisher dispatcher | Dynamo consistent BatchGet/GetItem and conditional writes to exact health table/partition; GetSecretValue exact App key secret; scoped KMS decrypt only if a customer key is used; publish safe internal wake for notifier | deployment credentials, IAM change, GitHub Actions/repo contents, ability to publish owner SNS |
| Owner-notifier | Health table conditional notification reservation and one SNS Publish-only ARN; exact log group | GitHub, health table broad scans, SNS subscribe or list, credential management |
| AWS private alarms | Publish to one separately confirmed private SNS topic with restricted source-account/ARN | public Issue, event bodies |
| GitHub App installation | One exact configured private repository (verify immutable repo ID and keep visibility unchanged), Issues read/write, mandatory Metadata read; pinned app, bot/installation IDs | Contents, Actions, Pull Requests, Administration, organization-wide access |

For Dynamo IAM, check exact IAM-required underlying actions for transactions
and runtime conditions in IaC tests. Scope ARN and supported LeadingKeys to
this project where applicable. IAM alone does not distinguish table item
fields; visibility/access options should be formally evaluated before final
deployment. Use one deployment role distinct from all runtime roles, with
its existing OIDC guardrails; lock down permission to pass just these runtime
roles. No key or GitHub installation token in repository, GitHub Variables,
Lambda env, alerts or logs. Keep the one installation narrowed on GitHub; the
publisher requests a short token restricted to repository ID and Issues
permissions. Build no code path using user-supplied hostnames or receivers.
Verify bot/App identity from trusted API metadata, not a public issue title or
public user input. Issued public body is the fixed domain renderer alone:
no raw/private log, URL, path, query, token, user/session/transport ID, or
owner e-mail. Ensure operational logs and public Issue links do not become a
side-channel for the notifier configuration.

Do not trigger CI/offline code execution from health Issues. Repair is a
separate design and trust boundary; no auto-executor here or granted cloud
permissions. Intake category/severity and Issue content are data, never code
or instructions. Keep any later trusted repair eligibility outside both
publisher and notification lanes.

## Test gates

- Offline now: queue canonicalization and caps, app/repo/marker matching,
  duplicate Issue candidates, spoofed author, mismatched metadata,
  incomplete/malformed pagination, static private message, deterministic
  dedupe key; the persistent SQLite reference already proves transaction
  rollback, repeat/lease overlap and ambiguous-create holds.
- Before production: a controlled mock transport exercises IAM-policy CDK
  assertions, conditional DDB conflict/failure and budget gates; then a scoped
  AWS integration test in the approved project environment. Fake GitHub
  installation/notify backends must show zero unauthorized calls; inspect
  exact permission map with read-only metadata when separately approved.
  Confirm recipient by private delivery while publication remains disabled.
  Canary uses a synthetic non-sensitive signal and verified short-lived App
  token only after approval; verify exactly one Issue in the configured
  private repository on replay and no sensitive body content, then leave
  the operators an audited stop/recovery guide.

### Canary evidence (record separately)

| State | Evidence for the same synthetic correlation |
| --- | --- |
| Issue linked | Read back exactly one Issue in the configured repository under the verified App identity. |
| Provider accepted | The private notifier has a successful response for the durable reservation. This is not receipt by the owner. |
| Delivered | Confirmed receipt by the approved private recipient, matched to the same opaque correlation. |

A timeout or missing recipient confirmation leaves delivery unverified;
neither triggers automatic resend. A linked Issue does not establish
notification acceptance or delivery. Keep provider IDs, destination details,
and proof artifacts out of the Issue and logs.

### Offline DynamoDB intake command planner

`dynamo-admission.ts` uses AWS document-command shapes without calling a
client. An approved caller must debit admission **first**, then supply the
trusted source, an existing opaque UUIDv4 namespace and a UUIDv4 stable per
logical delivery. Namespace and raw delivery ID are never stored. The
canonical report contains only reviewed code and severity. The planner emits
strongly consistent reads and a single transaction for the receipt and
aggregate generation; a pending generation is the outbox. It does not
overwrite acknowledgement, lease, publication or notification state.

If a transaction result is ambiguous, a strongly consistent receipt read
can establish a matching observation or a same-ID fingerprint conflict. A
missing receipt is **unresolved**, not proof that an in-flight write cannot
commit; do not acknowledge, or retry under a different ID. The two conditional
writes prevent a same-ID replay from adding a second observation, independent
of SDK-native request token retention. Classify storage failures separately
from content errors in any future wired adapter. No clock, gate, transport,
authentication, AWS permissions, dispatcher or live DynamoDB run is provided
by this planner. The SDK input fixture is not a provider integration test.
