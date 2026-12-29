# Tokyo runtime composition candidate (HOLD, offline)

This CDK unit cannot target a real account: the entrypoint accepts a known
fixture account, a non-routable HTTPS origin and a synthetic digest. It does
not create the existing table, hosting distribution, artifact bucket or secret;
it does not perform account lookups, upload artifacts or have a deployment
command. Run, from the existing infra/storage CDK workspace:

```
node --test runtime/*.node-spec.mjs auth/*.node-spec.mjs
node --input-type=module -e "import {synthOfflineFixture} from './runtime/stack.mjs'; synthOfflineFixture('./cdk.runtime.opaque','opaque-greenfield'); synthOfflineFixture('./cdk.runtime.hmac','hmac-reference')"
cfn-lint -r ap-northeast-1 -t cdk.runtime.opaque/IpadGameRuntimeCandidate.template.json cdk.runtime.hmac/IpadGameRuntimeCandidate.template.json
```

## Proposed account-layer rollout (not yet authorized here)

1. **Hosting/data first:** read-only inventory must positively match the
   previously created Tokyo deployment account and actual CloudFront distribution
   identity. Start with the existing storage IaC and named `ipad-game-data`
   from #43, with uppercase PK/SK and ACTIVE sparse `ScoreRankingV1` GSI.
   Check table/delete protection and preservation of table/distribution IDs in
   the change set. Never recreate a populated table to match the proposed name.
   First storage application does not have an API behavior or login-enabled web
   bundle. Read the actual CloudFront distribution HTTPS origin from its output;
   a reserved custom domain is also acceptable if explicitly approved, and
   must match both app callback and origins exactly.
2. **Auth/runtime second:** the owner must select the identity mode below.
   Provide the previous hosting output as a literal runtime
   stack input, never a token referencing the distribution that will consume
   the API. Provision a separate private versioned artifact bucket with an
   exact object key and Version ID (no CloudFront behavior for artifact bucket),
   checking the SHA-256 against the approved Node 24 ZIP manifest
   before ingest. `lambda.zip` has `index.mjs` and third-party notices and
   uses handler `index.handler`. Lambda publication compares `CodeSha256`
   to the same digest and retains prior numbered versions. The owner-approved
   runtime stack creates Cognito via #45 GameAuth, ready JWKS, an arm64 Node
   24 Lambda and a qualified `live` alias for six JWT-only API routes.
   Do not add a Function URL, NAT/ECS, general Lambda invoke path, public
   sign-up or long-term keys. Never point the live alias at `$LATEST`.
3. **Hosting behavior update, still IaC:** read the runtime stack's HTTPS API
   output as a literal hosting input in a separate change set. Add an origin
   for the Tokyo HTTP API and route only `/api/*`, sending `Authorization`
   without the viewer Host header, enforcing HTTPS, and disabling cache for
   all successes and errors. Rewrite only exact `/auth/callback` to the app
   shell; no SPA error fallback on API responses, no auth query in origin
   or access logs. Supply only public browser configuration from #45 outputs,
   and test the callback and Cognito JWKS CORS on iPad Safari. This avoids a
   hosting/runtime dependency cycle and prevents public frontend traffic
   until real auth, storage and restricted invocation have been proven.

## Owner identity modes: choose explicitly, no fallback

- **`opaque-greenfield`** is an option only for a genuinely new/empty
  score namespace. Before first use, protected owner preflight must
  corroborate account, table ARN/creation identity and retention settings,
  no prior production writers/aliases or imported backups for this board,
  and no existing score/run/identity data. An approximate DynamoDB
  `ItemCount`, a missing GSI result, or the synthetic flag in this fixture
  is not proof. Prefer a verified fresh table/namespace with writes stopped
  until activation, with the evidence attached to the protected release.
  Do not grant Scan to the runtime; if the state is ambiguous, hold.
  Set only `SCORE_OWNER_MODE=opaque-greenfield`; no secret ARN, service
  call, key material, new ManagedPolicy, or IAM boundary update is
  synthesized. The new dedicated execution role references the existing
  account's exact `policy/ipad-game-runtime-boundary`; its identity policy
  remains restricted to one table, one index and one log group. Preflight
  must match the actual attached policy and confirm its actions, resources
  and explicit denies. Build an expressly compatible artifact with the
  local ScoreOwnerDirectory adapter integrated and tested. The runtime
  creates stable random owner IDs only on first run, uses strong item reads
  in later runs, and does not read/write the directory for ranking.
  Mapping, runs and ranking data must stay in one consistent backup/restore;
  never add TTL or repair a missing mapping for existing data by minting
  a replacement. Failure or unavailable backup stops the affected work.
- **`hmac-reference`** is preserved as a blocked option if existing HMAC
  rows must remain valid or whole-table linkage is unacceptable. No secret
  call/current data migration or permissions change is approved here.
  The runtime artifact currently understands neither final strategy, and
  the synthetic digest/S3 descriptor is not a usable or approved ZIP.

The directory is private. The hash and random ID are not anonymous to
any principal with the whole table plus sufficient Cognito identity
knowledge; whole-table readers, backup custodians and deployers with code
replacement rights are trusted. Restrict such permissions and avoid
logging/exporting them. Public ranking returns only position, display name
and score, not opaque IDs, raw Cognito subjects, or DynamoDB primary or
secondary keys. No auto-fallback from existing HMAC data or release retry
may switch the owner identity mode.

## HMAC-reference alternative and protected trust boundary

The one existing score HMAC key must not appear in Lambda environment,
CloudFormation dynamic references/outputs, shell arguments, artifacts,
repository, browser, dashboards, tickets, or logs. The proposed HMAC code receives
mode plus one ARN-only reference `SCORE_OWNER_SECRET_ARN` for one exact Secrets Manager secret in Tokyo.
Use the AWS-managed Secrets Manager key, a stable randomly generated 32-byte
key encoded as 64 hex digits, no replica and no automatic rotation. The
runtime needs a new pinned dependency and small adapter: read precisely this
ARN / intended version from Lambda identity with a bounded deadline; validate
the exact expected format, cache one resolved value only within a warm Lambda,
and fail closed on missing/invalid/unavailable without logging response or
secret details. Keep version stable: rotate/overwrite only through a reviewed
data-migration plan, because existing run/ranking owners derive from that key.
The current bundle solely reads plaintext `SCORE_OWNER_KEY_HEX` and must
not be published as this target contract. Direct deployment is deliberately
not included in this candidate.

HMAC execution IAM uses a separate owner-owned permissions boundary;
both modes use a dedicated role outside the existing developer path and
neither edits the existing developer role or boundary. Identity and boundary allow only item Get/Put/Update on the
one named table, Query exclusively on the named GSI, CloudWatch writes on the
one predeclared Lambda log group, and GetSecretValue on that exact secret ARN.
DynamoDB transactions use the underlying item actions, not a blanket
transaction grant; do not introduce ConditionCheckItem, Scan, Delete, generic
Invoke, PassRole, or wildcard secrets. The boundary explicitly denies escaping
those resources and actions. Log retention is 14 days, reserved concurrency 4
(subject to account quota), and the existing route throttle is 5 req/s burst 10.
No enabled debug/request logging. Health smoke needs separate controlled access,
not a broad developer invoke grant.

ARN-only env prevents accidental disclosure through configuration. It does
**not** protect the key from a deployer allowed to replace runtime code that
assumes the role. Keep this function, execution role/path, permissions boundary,
artifact bucket and promotion authority under owner-approved account controls.
Before creating anything, inspect all inherited policies for code updates,
alias changes, direct invoke, PassRole, policy changes and indirect stack access.
Normal promotion must consume only digest/Version-ID-pinned approved main
artifacts under protected workflow/role; no untrusted branch, arbitrary code
upload, or secret access from GitHub. Any more privileged break-glass operation
requires separate authorization. Do not add a general AWS administrator or widen
the existing developer role as a workaround.

## Cost and release gates

Opaque mode adds strongly-consistent DynamoDB reads and a first-run
conditional put to the existing table, but no monthly secret resource.
The HMAC alternative adds one standard Secrets Manager secret at about USD 0.40/month plus
USD 0.05 per 10,000 API calls at public list pricing (before tax, exchange
rate and any regional/account variation). Cache only in memory and use
cloud throttles; these are guardrails, not a hard ¥3,000 cap. Confirm the
existing AWS Budgets 50/80 emails, 100% action targets the newly protected
function, stop/recovery retention behavior, resource tags, and actual cost
before enabling traffic. No reserved concurrency capacity charge is assumed;
do not configure provisioned concurrency. Storage, log ingestion, API calls,
Cognito and CloudFront are separate.

Before enabling public web traffic, evidence must cover: authenticated exact
routes, rejecting unauthenticated/ID-token/cross-user requests, durable
save/restore/ranking, proper JWT refresh/signout behavior, real no-store and
iPad Safari resume. CloudFormation rollback on stack failure is not application
rollback after a bad app promotion. Record the prior qualified Lambda Version
and the previous frontend release before publishing; release gates must prove
candidate behavior and prior version reversion without deleting retained
versions or data. The offline serialized template verifies shape only.

References: [DynamoDB transaction IAM](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis-iam.html),
[Secrets Manager pricing](https://aws.amazon.com/secrets-manager/pricing/), [#45 auth-gateway contract](../auth/README.md).

## 東京の実入力を使った計画候補

`makeRuntimeCandidate` の `PROTECTED_PLAN_ONLY` は東京・実アカウント形式・既に所有権の確認が済んでいるCloudFrontホスト・同じアカウントの固定境界ARN・バージョンとSHA-256で固定したLambda ZIP向け。対応するバンドルの明示的な `opaque-greenfield` だけを使い、鍵の方式や疑似エビデンスを受け付けない。ネットワーク呼出やAWS変更はしない。形の検査はAWSでの所有権・存在の確認ではない。

先に東京ストレージ、CloudFront、S3の版、ZIP内容 hash、予算停止、境界の実ポリシー/版、既存スコア領域を別々に検証する。確認不能なら認証も配布も実行しない。変更セットもこの関数からは作らない。

初回の保護済み候補は `ingress: 'held'` を明示します。実行枠は0で、API・呼び出し許可・API出力を作りません。Cognitoの招待限定画面は残るため、ゲートを通過するまで招待しません。保護済みランタイム案では `ingress: 'enabled'` を拒否します。停止保護の実地確認（対象と読戻し、通常の更新経路で停止を上書きできないこと）の後、`makeIngressCandidate` で別スタックの候補を合成します。固定 `live` alias と東京Cognito pool/clientは同じ対象から読戻して照合します。この候補は初回ランタイムの0を引き上げず、通常配布からのランタイム再適用も許可しません。公称枠4は実行経路のない合成専用fixtureでのみ表現できます。これは稼働済みAPIの切り戻し方法ではありません。切り戻しに使うと既存APIを削除する差分になるため停止してください。

### 本人専用の住まい内覧（保護プランのみ）

通常の合成は設定なしのまま。対象の認証済み構成を確認した後に限り、保護プランで `enableHomeTourParameters: true` を明示できる。本人の Cognito sub・本人限定 Sites の URL は合成入力、GitHub、ビルド成果物、スタック出力または操作ログに書かず、承認済みの配布時に NoEcho パラメータとして両方を渡す。この合成は入口を開かない。本人以外にリンクが出ず、元の Sites も本人限定のままであることを確認する。

本人・URL・無効化を変更する場合はいずれも新しい非機密の `HomeTourConfigGeneration` を指定する。無効化は両値を空にする（以前の値を再利用しない）。変更セットに Function の設定更新、ReleaseVersion の置換、LiveAlias の新版への更新がそろわなければ適用しない。設定を変更したのに世代番号を据え置く操作は禁止。NoEcho は取得権限の代わりにならないため、関数設定と保持された旧版への読み取り・呼び出し権限も既存の保護境界内に限る。無効化・本人変更後に旧設定の版を再公開しない。

### 停止候補の認証契約（#572）

`infra/storage` で `node --test runtime/stack.node-spec.mjs` を実行する。
停止候補は招待制の単一ユーザープール・クライアントと同じ発行者をLambdaへ渡し、
予約枠0、APIと呼出権限なしのままであることを合成結果から確認する。
これは模擬入力の検査で、実際の認証、JWT付きAPI、配信を開始しない。
