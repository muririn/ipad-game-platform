# Exact CREATE receipt for held storage

The fresh owner/main preview records the exact validated CREATE request and AWS-returned identifiers as digests after verifying the reviewed stack and five additions. An empty directory under the runner's temporary path receives one exclusively created preview-receipt.json. GitHub Actions uploads only that file, with a run-and-attempt-specific name, for one day; it never uploads the template, ARN, account ID, client token, or credentials. The legacy preview remains unchanged.

Before requesting the existing short-lived AWS apply role, apply must retrieve a unique artifact from the official Actions API for the exact, successful, still-fresh owner/main attempt. The bounded ZIP must have the provider's size and SHA-256, exactly one regular receipt member, correct repository and main source, and valid creation/expiry timestamps. Accept neither a user-supplied artifact nor an independent archive from another run.

If AWS omits the change-set type, reconstruct the request with the independent CloudTrail binding, exact synthesized template and AWS-bound IDs, and compare to the provider receipt. Explicit non-CREATE, conflicting, invalid, or alternate-only types are still rejected. A missing receipt or missing audit event cannot be bypassed. The checks on the actual reviewed stack, originals, inventory, five Add operations, disabled ingress and single execution remain in place. This receipt doesn't authorize execution, resolve unknown older candidates, or make an expired preview reusable.

Local checks: python3 -B -m unittest discover -s infra/preflight -p 'test_held_storage*.py'. Do not dispatch production workflows to test receipt parsing. Keep any provider failure as HOLD, not as approval to retry an AWS write.

### Investigating a receipt verification stop

`Observe historical storage receipt (GitHub only)` reads only the matching
run `52758260722`, attempt 1, and its official GitHub artifact. On protected
`main`, the repository owner may run it once while that artifact is still
retained. It logs a fixed phase name: context, current Git ref, historical run,
artifact list or origin, download, archive integrity, or temporary storage.
It never assumes an AWS role, uploads evidence, writes a file usable by
the apply workflow, or indicates that the historical preview can be applied.
A pass is only a later GitHub-side observation and does not identify the cause
of an earlier failure by itself. Do not rerun the failed apply.

The one-run GitHub token is opaque. The transport accepts the legacy and
documented stateless installation token alphabets, rejects whitespace and
config/header delimiters, and authenticates only against GitHub's existing
endpoint. The retrospective diagnostic reports token input rejection
separately from workflow context rejection without reporting any token
properties. No token decoding, scopes, or permissions are added.
