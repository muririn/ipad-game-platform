# F06 DynamoDB adapter (offline, not deployed)

## Persisted contract

The existing #23 base table is string **PK / SK** (uppercase). F05 defines a `SaveStore` port, not a deployed physical key schema. The scoring adapter uses reserved `SCORE#` key prefixes and does not rename or replace the base table.

| PK | SK | Fields |
| --- | --- | --- |
| SCORE#RUN#runId | RUN | keyed owner digest, pinned rules/version/seed, expiry, purge timestamp, accepted receipt |
| SCORE#G#game#B#board | META | fixed-width acceptance sequence |
| same board | OWNER#keyedDigest | best score, RankPK, RankSK, public display name/score |

Keep the owner item key stable. A first or improved best updates the owner item in the same three-action transaction as the run receipt and board sequence. A tied/worse result checks the current RankSK and bestScore in the same transaction by setting the non-indexed bestScore to its existing value. The logical owner row is unchanged; rank keys, projected score, and display name are not in the UpdateExpression. This intentionally uses UpdateItem rather than ConditionCheckItem, which the runtime boundary explicitly denies. DynamoDB derives the old/new index entries; application IAM needs no DeleteItem, and no unbounded history is written. Accepted receipts remain authoritative on ambiguous retries. Rank order is inverse score ascending and then earliest sequence; keep one rules-compatible board per season/version policy.

## Required additive infrastructure (not part of this patch)

Provide sparse GSI **ScoreRankingV1** with string HASH **RankPK**, string RANGE **RankSK**, and INCLUDE projection `displayName` and `publicScore`. Base and index key attributes are always projected by DynamoDB; the Query requests **only** displayName and publicScore, and the service adds ordinal rank without returning keys. Permit only Query on that index ARN and separately authorize the existing base-table reads/writes. No new DeleteItem, Scan, IAM, or CDK changes are in this patch. TTL cleanup of `purgeAtSec` requires independently authorized infrastructure; the adapter checks expiry itself.

Before enabling ranking endpoints, use `await store.assertRankingReady(gameId, boardId)` against an authorized known board. An active empty index passes. An absent table/index or supported backfill error fails as `RANKING_UNAVAILABLE`; surface as 503 and keep the rollout off. Authentication, SDK/transport and configuration errors do not count as readiness. No Scan, base Query or unsafe fallback. Hold deployment for explicit GSI approval and a deployed ACTIVE check. Never deploy an adapter version that assumes this index before the index is ready.

GSI reads are eventually consistent, so a completed score receipt remains authoritative even if the public ranking temporarily displays older information. There is no immediate-read guarantee. One ascending, bounded Query of at most 20 items, no fan-out or pagination to compensate. The index consumes one of the table's default 20 GSI slots and projected storage. A first best adds one GSI write; an improved best changes the index key and incurs an old-entry removal plus new-entry write. Equal/worse results and run/META writes require no index mutation. Conservatively charge the equal/worse owner operation as a transactional base-table UpdateItem, not a ConditionCheck read; actual AWS capacity/permissions were not tested. Account for these billable operations and the index read limit in the cost estimate; confirm resulting monthly costs and throttling settings through the approved infrastructure ticket. Monitor board/META contention ahead of scaling. [AWS GSI behavior and write costs](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/GSI.html) · [AWS quotas](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ServiceQuotas.html).

If lower-case or legacy standalone RANK rows are discovered in any live environment, stop and assess scope. This patch does not migrate, delete, backfill or dual-read older data. HTTP auth must derive the owner from verified claims and invoke bounded replay validation with the pinned seed/rules, not a client score.

## Deadline and verification

The store uses a shared **4-second** wall-clock request budget across reads, transaction writes, recovery reads and backoff; the SDK uses a **2-second** cap per call and `maxAttempts: 1`. Deadline expiry aborts a running SDK request and yields a retryable failure. An abort cannot undo a write already accepted by DynamoDB. The identical run/digest retry checks its durable receipt before attempting a new write. Synchronous replay verification is separately input-bounded and must not dispatch a transaction after the monotonic budget expires.

Deployment composition would reuse one SDK client per Lambda execution environment:
```ts
const store = new DynamoScoreStorage(sdkDocumentPort(defaultScoreDocumentClient()), scoreTableName);
await store.assertRankingReady(gameId, boardId); // deployment readiness check, not a per-request extra read
```

From the repository root with Node.js 24: `npm ci && npm run lint && npm run typecheck && npm test && npm run build`. Backend fixtures: `npm --prefix ipad-f06-dynamo test`. Tests exercise deterministic sorting/projection, stable owner improvement without deletion, trusted receipts/races, missing-index fail-closed readiness, actual SDK wire marshalling and deadline signal propagation through an in-process stub. No AWS credentials, network socket, deployed Lambda, or live DynamoDB schema were used.
