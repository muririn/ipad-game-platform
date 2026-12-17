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
