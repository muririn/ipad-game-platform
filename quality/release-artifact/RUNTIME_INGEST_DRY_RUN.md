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

## First release: protected local ZIP candidate (#696)

The stopped runtime needs a pinned Lambda ZIP before Cognito issues the real
pool and client IDs for the frontend. On a protected operator machine, obtain
the exact successful public main Verify run and attempt. From verified helper
code, with an independently verified clean checkout of that SHA and freshly
installed locked dependencies (`npm ci`, Node 24), run:

```sh
python3 -B quality/release-artifact/prepare_held_runtime_source.py \
  /path/to/verified-source SHA VERIFY_RUN VERIFY_ATTEMPT /path/to/private/new-candidate
```

Do not use a shared or concurrently writable parent directory. The GitHub
lookups are public and unauthenticated; rate limits, stale runs and failed
checks stop the operation. The private local output includes the ZIP, its
manifest, and a receipt only after source and bytes are checked. It neither
establishes private S3 storage nor proves a frontend pair. Do not put local
output into Actions artifacts or a public log. When the separately authorized
held runtime and its Cognito outputs are verified, build both artifacts in one
controlled attempt from one approved source and require both readbacks for
#352. Do not carry an old ZIP into that pair.
