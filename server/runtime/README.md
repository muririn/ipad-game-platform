# F09b API boundary (offline, no deployment)
Use Node 24. From repository root, run npx --no-install tsc -p server/runtime, then node --test server/runtime/handler.node-spec.mjs. Root Vitest discovers the wrapper. The handler never imports a browser/dev fixture and this directory does not declare Lambda deployment settings.

Give createHandler a canonical HTTPS game origin, the expected Tokyo Cognito issuer, app client ID, distinct read/write scopes, allowed game IDs, and server-only ports. Pass only the original HTTP API v2 event from an authorizer-backed route whose issuer/audience, access scope and signature have already been verified by API Gateway. Scope Lambda invocation to these routes. Never expose an unguarded direct invocation or allow end users to construct requestContext. This code is not a JWT signature verifier. The browser token is not decoded here. Missing Origin on same-origin Safari GET is allowed; fetch metadata and Origin when present must match the configured deployment. Set no-store on edge/auth errors separately.

Require request-scoped ports to propagate AbortSignal all the way to AWS calls. The default five-second response deadline also aborts pending work. A timeout cannot undo a committed write: retry with the same request ID and payload. F05 supplies revision, schema and receipt semantics. F06 is responsible for run ownership (map mismatches to RUN_NOT_FOUND), replay validation, server-side scoring and public display-name checks. Translate their exceptions to known domain codes only. Do not return raw identity, headers, replay, request, or AWS errors to logs.

The local tests use synthetic trusted/invalid gateway contexts and stubbed stores; no claim of successful Cognito, persistent-store, Lambda, network, or device acceptance. Wiring must include real adapters, rate limits, budget and invocation checks, and fresh-session restore with a bounded wait for ranking projection.

## Offline composition candidate

`entrypoint.handler` is the Lambda candidate, with a single warm DynamoDB
document client, SDK retries capped at one, and per-request abort propagation
through both adapters. No memory/fixture fallback and no public Lambda URL.
Bundle the server entry separately from Vite. Gateway JWT scopes, issuer,
audience and Lambda invoke permissions must be enforced before deployment.
The SDK transport is stubbed within one process in the tests; no AWS service,
local database, credentials, or socket is used.

Required deployment configuration, with no defaults:

| Variable | Purpose |
| --- | --- |
| APP_ORIGIN | Exact game HTTPS origin |
| COGNITO_ISSUER, COGNITO_CLIENT_ID | Tokyo User Pool issuer and public app client ID |
| API_READ_SCOPE, API_WRITE_SCOPE | Distinct configured access-token scopes |
| GAME_DATA_TABLE_NAME | Shared Save/Score uppercase PK/SK table with ScoreRankingV1 GSI |
| SCORE_OWNER_MODE | Required exact identity mode; see the offline proposal below |

### Explicit score identity mode (offline option, rollout held)

- **`SCORE_OWNER_MODE=opaque-greenfield`** is only for a documented new or empty
  score store. It takes **no HMAC configuration**: even a present-but-empty
  `SCORE_OWNER_KEY_HEX` or any unknown `SCORE_OWNER_*` setting is an error.
  The proposed IaC emits this exact mode plus the table and the same origin,
  issuer, client and scope variables above. No Secrets Manager/SSM, additional
  table/index, or new permission boundary is needed by the code path.
- **`SCORE_OWNER_MODE=hmac-v1`** preserves the original HMAC and requires the
  original key input under an explicit mode, solely for legacy compatibility
  and offline tests. **Do not deploy using a plaintext key in Lambda
  config.** Config-readable developer roles must not have access to the
  secret in any environment or logs. The ARN-only IaC candidate
  `hmac-reference` is a separately blocked future design; this runtime does
  **not** support that mode or fetch any secret. It won't silently treat the
  ARN as a secret or switch modes.
- Missing mode, conflicts, unknown configuration and unsupported modes fail
  closed before an SDK request. There is no fallback, backfill, owner reset
  or automatic mode switching. All retained release artifacts for rollback
  must understand the chosen mode. Do not switch into opaque mode to try to
  reach an existing HMAC run/score. If the first launch is not demonstrably
  greenfield, stop; preserve the old mode and design an approved private
  reference adapter/migration. No runtime Scan is authorized, and an empty
  ranking does not prove the absence of old runs or saves. Production remains
  on hold for independent proof of new/empty score storage and protected review.

Opaque mode addresses a private mapping row using a scoped digest of the
verified issuer and subject. Start uses a strong read and a conditional
first-write to establish a stable random pseudonym. Concurrent/ambiguous
writes are reconciled by one strong reread. Finish is lookup-only; an absent
mapping or someone else's run returns the same 404. Saves and the bounded
ranking query are unaffected. The directory row has no GSI fields or expiry
and must be consistently backed up/restored with the scores. Do not delete a
mapping independently of its runs/ranks. The pseudonym isn't returned or
logged, but **a whole-table reader who knows a subject can correlate the
private row to score data**. A separately held HMAC prevents that straightforward
join. This is pseudonymization, not anonymization.

Start and finish each add one strong read; a new owner adds one conditional
write and small permanent row. The identity operation has a 1.5-second cap
under the common HTTP deadline. No mapping work is added to ranking or saved
game routes. Track latency and cost in authorized validation rather than
assuming the new mode is free. The active Breakout board remains `breakout-v1`
because score comparability follows the rules version. The sparse GSI is
eventually consistent.

The production runtime requires the #5 save adapter and #39's score
non-improvement transaction (owner CAS through UpdateItem, not disallowed
ConditionCheckItem). If #39 is absent, do not broaden IAM or deploy
the score path: an equal/worse score cannot commit. The integration
test explicitly fails if such a transaction uses ConditionCheck.

Run `node --test server/runtime/{handler,production,score-owner-directory}.node-spec.mjs`,
`npx tsc -p server/runtime`, and `npm test` on Node 24. Add the runtime
tsconfig to root typecheck and package the entry separately before deployment.
