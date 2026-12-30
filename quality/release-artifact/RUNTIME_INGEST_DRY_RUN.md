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

### Exact-version handoff from the local first-release candidate

In a protected private directory, supply an independently obtained expected ZIP
SHA-256, the verified account and the current `main` SHA/Verify run/attempt.
The helper rechecks GitHub source at each stage but does not authenticate
locally supplied AWS response files. Never accept uploaded or pasted claims as
those files; only the authorized producer/reader may capture live replies.

```sh
python3 -B quality/release-artifact/held_runtime_ingest.py \
  put-input CANDIDATE ACCOUNT SHA RUN ATTEMPT EXPECTED_ZIP_SHA NEW_PUT_INPUT
python3 -B quality/release-artifact/held_runtime_ingest.py \
  get-input CANDIDATE ACCOUNT SHA RUN ATTEMPT EXPECTED_ZIP_SHA NEW_GET_INPUT \
  --put-reply PROTECTED_PUT_RESPONSE
python3 -B quality/release-artifact/held_runtime_ingest.py \
  descriptor CANDIDATE ACCOUNT SHA RUN ATTEMPT EXPECTED_ZIP_SHA NEW_DESCRIPTOR \
  --put-reply PROTECTED_PUT_RESPONSE --get-reply PROTECTED_GET_RESPONSE \
  --downloaded PRIVATE_EXACT_VERSION_ZIP
```

No command makes an AWS request. The first result describes only a conditional
single [PutObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html)
and the second pins [GetObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html)
to the returned immutable version and checksum mode. The trusted operator must
verify the account, existing bucket, stopped distribution and effective write
guard before use. A blocked or ambiguous role is HOLD, not a reason to switch
identities. On conflict or an unknown write outcome, do not resend or force an
overwrite. Do not use a latest-object read or ETag as SHA-256. The descriptor
accepts only the same PUT/GET version, AES256 headers and downloaded bytes
identical to the candidate; it is not authorization, audit evidence on its
own, deployment or frontend attestation.

**Live read only:** owner/main may run `Observe runtime ZIP ingest latch (read only)`
to classify attachment of the existing stop policy to the dedicated ZIP role.
The workflow requests a 15-minute Developer session scoped to `GetRole` and
`ListAttachedRolePolicies` on just that role. It does not assume the writer or
invoke S3. Attached means do not try the write; unverified/different accounts,
roles, partial listings, or service errors HOLD. Not attached does not test the
write path, policy contents, or budget controls and is not release permission.
