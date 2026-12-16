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
| SCORE_OWNER_MODE | Explicit `opaque-greenfield` only on a verified new namespace; legacy keyed runtime accepts `hmac-v1` or no mode. Mixed or unimplemented modes fail closed. |
| SCORE_OWNER_KEY_HEX | Legacy mode only: stable randomly generated 32-byte HMAC key in 64 hex digits, provided via an approved private deployment secret mechanism |

Opaque mode must have no key or secret reference. It uses a private consistent-read DynamoDB directory; authenticated run start can create a mapping and finish only looks it up. No implicit conversion of existing scores.

Never set the key in repo, browser, workflow arguments, stack outputs or logs.
Do not rotate/replace it without an owner-key migration plan: rotating it
would change run ownership and rank deduplication. Production secret
provisioning, regional deployment, IAM checks and readiness smoke remain
outside this candidate. The active Breakout board is `breakout-v1` because
score comparability follows the rules version; a changed version needs a
board/version rollout plan. The sparse GSI is eventually consistent.

The production runtime requires the #5 save adapter and #39's score
non-improvement transaction (owner CAS through UpdateItem, not disallowed
ConditionCheckItem). If #39 is absent, do not broaden IAM or deploy
the score path: an equal/worse score cannot commit. The integration
test explicitly fails if such a transaction uses ConditionCheck.

Run `node --test server/runtime/{handler,production}.node-spec.mjs`,
`npx tsc -p server/runtime`, and `npm test` on Node 24. Add the runtime
tsconfig to root typecheck and package the entry separately before deployment.
