# Production release isolation candidate (#144, not deployed)

Generate with `python3 make.py > release-roles.json`. Both role creation and writes
are closed by default. No developer or human IAM principal is edited here. This
candidate does not authorize attaching or detaching policies, changing function
concurrency, deploying CFN, assuming other roles or deleting storage.

## Preconditions before even enabling role creation

1. Record private GitHub environments `production-static-release` and
   `production-runtime-ingest`, repository visibility and effective main-only
   deployment branch rules under the user's actual plan. An environment name in
   workflow YAML or IAM is not branch enforcement. Validate the literal AWS
   STS/OIDC subject without logging token contents against the same immutable
   repository identity as the existing role. If GitHub tenant uses a custom
   subject template or cannot demonstrate those controls, HOLD. This does not
   add branch protection or alter installed OIDC.
2. Account administrator using human SSO must retain control. Before enabling
   automation, remove the existing **GitHub** main developer role's Admin mode,
   or independently demonstrate an AWS Organizations SCP that prohibits all GitHub
   principals from changing release/budget controls and bypassing the stop.
   The same main trust with AdministratorAccess otherwise bypasses isolation.
   Audit existing STS sessions, alternate roles, CFN service roles, direct calls,
   attachment/detachment/PassRole paths, and AWS access for CI; do not revoke
   legitimate human Administrator access.
3. This template supplies an explicitly denying policy and starts with an attachment
   to both roles. An independent budget/owner path must be able to attach the exact
   policy to both roles, without granting rights to attach arbitrary policies or
   modify CI trust. Existing budget template targets the legacy static-release role
   only. Do not detach the new stops before proving live notifications, budget
   attribution, current month headroom, the freeze read-back, and unrelated IAM
   scope unchanged. Keep the AWS stack reconciler from detaching an emergency
   stop: serialize changes and first record the actual state; owner-only recovery.
   The eventual budget mechanism must fail closed on absent/stale state, not only
   a delayed above-threshold notification. A role created with stop attached
   is not evidence of working stop automation.

## Promotion split

- A static publisher can read and write only the expected bucket and existing
  object paths. Put immutable assets first, verify SHA-256, then update exact
  entry-point files, verify CloudFront headers/bytes, and preserve prior object
  versions for rollback under the same gate.
- Runtime ingest only puts bytes at the fixed digest path, requires conditional
  If-None-Match and expected bucket ownership in the request, and can read back
  the exact version. The staging code verifies digest; the AWS glob scopes the
  path and cannot enforce all hex characters in the digest. No write buttons,
  OIDC workflow or actual promotion is enabled by this candidate.
- The authenticated runtime is CFN-owned. Do not grant the GitHub actor
  `lambda:UpdateFunctionCode`, `PublishVersion` or `UpdateAlias` directly as
  a workaround; this causes drift and bypasses exact change-set validation.
  After the isolated runtime exists, separately review a CFN path accepting only
  the exact immutable S3 version and a single code/version/alias promotion.
  Use an independent coordinator with no arbitrary template/execute rights,
  a dedicated service role with only Lambda function/numbered-version/live-alias
  permissions, and an AWS-side stop enforced on caller and service role. The
  existing shared main Admin role, path-changing, API/ingress changes, IAM
  changes, additive wildcard trust, or approval by workflow variable alone are
  not a substitute. Use readback of the alias version and Lambda CodeSha256;
  before exposure, prove previous version rollback and live ingress tests.
  Current #35 owner controls remain in place. This candidate deliberately does
  not grant the runtime mutation role until that account-side control is proven.

### 初回ZIP一件の時間制限付き候補（#722、オフラインのみ）

停止解除パラメータは使わない。既存の停止ポリシーを添付したまま、開始と終了をUTCで固定した最大15分の候補を別途生成できる。候補はSHA-256から決まる東京のZIPキー一件以外の `PutObject` を拒否し、当該キーも専用取り込みロール以外、時間外、`If-None-Match: *` のない書込は拒否する。許可や信頼を新設せず、既存の条件付き書込許可を必要とする。期限経過後は再びすべての `PutObject` が拒否される。これはIAM条件付きアクセスであり、実際の書込バイトのSHA照合は #698 の別条件。

```sh
python3 -B -m unittest discover -s infra/bootstrap/release-isolation
python3 -B infra/bootstrap/release-isolation/one_zip_window.py --sha256 <検査済みSHA256> --start <UTC日時> --expiry <UTC日時>
```

生成だけではAWSを変更しない。実変更は、現行スタック・添付先が既存の専用2ロールだけであること・予算と停止状態・候補を確定した同一CIを照合したうえで、新しい差分を審査する。停止ポリシー文書以外の変更、未確認の添付先、一般公開、承認された時間外の操作は中止する。IAM反映が読み戻せない場合はZIPを保存しない。既存の完全停止テンプレートへ戻す差分を事前に用意し、成功・失敗にかかわらず読み戻し、旧停止文書と同じことを確認する。この候補は昇格・実行の許可や、配信開始を表すものではない。

AWS公式: [NotResource](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_notresource.html)、[グローバル条件キー](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_condition-keys.html)。
