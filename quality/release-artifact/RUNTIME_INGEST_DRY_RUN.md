# Runtime artifact ingest dry-run · no credentials in Actions

The existing candidate workflow remains manual, on private main only, and uses
only `contents: read` and `actions: read`. It does not request OIDC, assume a role,
or run AWS CLI. The workflow performs a dry-run using a synthetic account and
deletes its output; no actual account or protected deployment plan should be
included in GitHub workflow inputs, artifacts or logs.

For the actual planned account, the separate trusted operator uses the raw
authenticated GitHub status files and candidate bytes checked in #133:

```text
python3 quality/release-artifact/prepare_runtime_ingest.py ACCOUNT \
  pin.json main-ref.json run.json artifact.json github-outer.zip new-private-plan
```

The output is only two local files: exact validated Lambda bytes and its
deterministic S3 PutObject request JSON. The request fixes the expected bucket
owner, approved region-derived bucket, SHA-256 address, SHA-256 checksum, SSE-S3,
and `If-None-Match: *`. No overwrite, deletion or ACL is requested.

Before any write, the existing #35 gates and exact-release authorization still
apply. Independently corroborate the target AWS account and approved short-lived
role, existing bucket ownership, versioning, all-public block and TLS policies.
Existing GitHub smoke role is read-only identity proof, not deployment.
The existing static release role does not write this private runtime bucket;
do not repurpose it or enable the developer-admin mode for this workflow.
Use only an already authorized isolated artifact-writer identity. This change
neither creates that identity nor expands policies. The resulting request is
designed to be consumable as `s3api put-object` input (with the local ZIP
provided separately as the CLI body); it is not an invocation or an approval.

On a name conflict or HTTP 412/409, do not force overwrite; inspect the
existing exact version using the authorized reader. Only a live put response
with non-null VersionId, followed by a read-back of those exact bytes and
checksum, can feed `synth-verified-release.mjs`. Subsequent authenticated held
runtime, edge/origin, and public frontend deployment are separate stages;
none of those stage roles or permissions are mixed into the artifact checker.

API contract: [Amazon S3 PutObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html).
