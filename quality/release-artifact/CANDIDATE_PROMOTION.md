# Read-only Lambda promotion candidate verification

This is a candidate-byte verifier, not a deploy command or an attestation authority. It never downloads an archive, extracts to disk, invokes candidate code, calls AWS, consumes a credential, or changes a branch. Run it with Python 3.11+ from **protected verifier code**, not the checkout or workflow being evaluated.

    python3 verify_lambda_candidate.py pin.json current-main-ref.json workflow-run.json artifact.json candidate.zip

The controller must authenticate its read-only GitHub source itself and fetch current main ref, completed run and artifact metadata for the one expected repository and IDs. Inputs correspond to GitHub REST get-a-reference (heads/main), get-a-workflow-run, and get-an-artifact. Use the bounded ZIP downloaded by an authorized path. The SHA-256 of the outer GitHub archive is distinct from the executable Lambda ZIP hash. Obtain that inner hash independently from an approved reproducible build; do not promote a value supplied only by the candidate or its own manifest. Trusted pin keys: integer repo_id, workflow_id, run_id, attempt, artifact_id; lowercase hexadecimal commit (40 chars), archive_sha256 and lambda_sha256 (64 chars each). Do not publish real pins or private response payloads.

Read authoritative state again immediately before any consequential application: main might have advanced, a run or artifact may have expired, and a passing check is not a budget or rollback decision. The consumer must separately pin S3 bucket ownership, exact object VersionId and Lambda's base64 CodeSha256. Keep candidate retrieval and any write-capable release roles separate. No positive output authorizes release. Do not undo authorization or data-access restrictions to materialize an archive unavailable to this runner.

## Paired frontend and Lambda candidate

For a release that needs both artifacts, pin the repository and Verify workflow IDs, exact current main commit, run ID and attempt once for the pair. Both artifacts must come from that **same successful main push attempt**, not merely the same commit. Record each artifact's ID, outer archive digest, independently expected payload digest(s), and expiration separately. Do not mix attempts or substitute a synthetic frontend artifact.

Read back both artifacts through an authorized path and verify their bytes before reusing the pair. If either is missing, expired, inaccessible, corrupt, or mismatched, HOLD the whole pair. Once the build inputs and artifact access are approved, create a fresh pair in one controlled build attempt and verify both receipts anew; do not carry forward one artifact or retry on each observation. This check does not authorize deployment, alter access restrictions, or replace the budget and rollback gates.

## Evidence to record separately

- **Build checked:** record the tested revision, command and exit result. Local CI and synthetic frontend output are not upload or release evidence.
- **Candidate pair verified:** record the same main SHA, Verify run/attempt and both artifact IDs plus checked digests. If any required evidence is missing, HOLD.
- **Production verified:** after the authorized application, read back the HTTPS frontend revision and the live Lambda code digest against the approved pair. A merge, artifact upload, or change-set success alone does not verify production.
- **Rollback verified:** after an authorized rollback, read back both restored versions; an unknown result stays HOLD pending reconciliation.
