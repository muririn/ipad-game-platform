# Runtime CI → held IaC handoff

`Check runtime candidate for held IaC planning` is a manual, private, read-only GitHub
Actions workflow. Dispatch only from current main with an independently recorded pin
for the Verify artifact; reuse CANDIDATE_PROMOTION.md. It neither promotes nor creates
an AWS credential. Repository administrators should not treat the dispatch itself as
approval. A failed, stale, inaccessible (including 403), or expired artifact is HOLD.

After existing #35 evidence gates for an artifact ingest are met, the separately
authorized operator ingests the matching ZIP into the existing private versioned
artifact bucket. Read back **that exact version** from S3 with checksum enabled
under an authorized separate account identity; do not infer VersionId from a key
listing or substitute a latest object. The trusted operator normalizes the
authenticated response into `{bucket,key,versionId,checksumSHA256}` and preserves
its source and downloaded bytes in protected local storage. The helper does NOT
authenticate these local files or make any AWS requests; never use a descriptor
provided by the CI artifact or unverified input.

On a trusted checkout of the same current main commit that passed the workflow,
from the CDK workspace (dependencies installed, no AWS environment required):

```
node runtime/synth-verified-release.mjs protected-pin.json protected-plan.json \
  trusted-s3-descriptor.json downloaded-version-lambda.zip quota-evidence.json new-private-output
```

The plan JSON uses existing `makeRuntimeCandidate` production inputs without
`artifact`, with `mode: PROTECTED_PLAN_ONLY` and `ingress: held`. Never commit
real account details or logs. The helper binds the independently pinned digest
and checksum to the exact bucket/key/version readback and synthesizes through
the existing stack. It also checks the current checkout matches the verified
pin and runs the [regional quota gate](../../infra/preflight/LAMBDA_CONCURRENCY.md)
against the synthesized held template. When quota validation fails the helper
removes its newly created unreviewed output directory. It produces a local held template only, not a change set or
approval. #35 evidence, scope-specific account identity and exact change-set
approval still precede production writes; Edge/publication stay separate.
