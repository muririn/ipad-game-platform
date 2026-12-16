# F06 DynamoDB adapter design (offline, not deployed)

This seam removes full-board scans while keeping the local score contract: server-issued run, bounded replay, exactly one accepted result, best per owner, top 20 and first accepted best wins ties. This directory contains a TypeScript storage adapter and tested key/ordering helpers. It builds DynamoDB document requests through an injected client port; tests use a fake and never import an AWS SDK or do network I/O.

## Items and access patterns

Use a table with string PK and SK. Use a server-selected board ID to isolate incompatible scoring changes or seasons; pin it when issuing the run. Rules updates can share a board only after deliberate compatibility review.

| PK | SK | Private item fields |
| --- | --- | --- |
| SCORE#RUN#runId | RUN | keyed owner digest, board, rules version, seed, expiresAtMs, purgeAtSec, optional accepted digest and receipt |
| SCORE#G#game#B#board | META | fixed-width sequence; absence is treated as twenty-four zeroes |
| same board | OWNER#keyedDigest | current best score and current rank SK |
| same board | RANK#inverseScore#sequence | display name and score |

Hash a canonical, unambiguous issuer and subject pair with a server-secret HMAC-SHA256; never expose keys or accept an owner from a client body. Keep the key stable across the leaderboard lifetime or perform an explicit migration. Ranks contain no owner key. Start via conditional Put (run must not exist). Persist the seed and dispatch by pinned rules version. Convert milliseconds to seconds for DynamoDB TTL. TTL is asynchronous cleanup only, not expiry enforcement; define receipt retention and treat expired retained receipts explicitly. Discard the full input replay after bounded validation, digest and scoring.

## Transaction and retry seam

1. Strongly read the run; compare owner before returning any information. Canonicalize replay/display name and hash. If completed, return stored score for the same digest or reject a different digest. For an unfinished run, enforce service-clock expiry, validate/simulate from the pinned seed and rules, and compute the score.
2. Strongly read META and the owner's best; build a transaction. Update run conditionally on owner/unchanged issued fields, unset acceptance, and expiresAtMs greater than the new sampled service time. Atomically update META from the observed sequence to its successor. Sequence serializes accepted finishes on this board. A deadline may pass during network transit after that sample; document expiry as a service acceptance check, not a database wall-clock assertion.
3. On first/improved best, conditionally Put/Update OWNER only if absent/the observed pointer still matches; delete the old rank item if any and Put the new one (require it absent). On equal/worse score, retain the current rank and condition-check the owner pointer instead. Assign acceptance sequence to every successful finish, including non-improving ones. Never target one item twice in a transaction.
4. After a timeout/unknown outcome or conditional conflict, strongly reread the run before rebuilding or returning. Same digest returns its receipt, different digest conflicts, otherwise retry from fresh reads with a small budget and jitter. Reuse an AWS ClientRequestToken only for byte-for-byte identical transaction parameters; a rebuilt transaction (new time/sequence, for example) needs a new token. Do not rely on AWS token retention for app idempotency.
5. Read top 20 with a strongly consistent ascending base-table Query, PK equality, begins_with(SK, 'RANK#'), Limit 20. Do not FilterExpression the result; use a key condition. Return only projected display name and score plus generated ordinal position. No GSI lag or full scan. For a board larger than a launch-scale workload, benchmark the intentional hot META/board keys before expansion; changing the ordering model is a separate decision.

## Verification and integration remaining

The mocked contract tests cover strong reads, conflicting transactions, timeout after commit, changed digest, distinct tokens for rebuilt writes, equal and competing scores, cutoff, invalid score and top-20 projection. The fake only models the expressions used here and is not proof they work against DynamoDB. Wire an AWS SDK v3 DocumentClient port into the server, map the existing bounded/canonical replay service to the verification callback and owner digest, and validate with DynamoDB Local or an explicitly approved test environment before production. Real SDK typing/expression execution, auth, IAM, table provisioning, rate limits, migrations, API hookup and deployment are not tested here.

Verified with Node 24: `npm test` (two key-contract and five storage-contract tests).
