# Actual DynamoDB Local integration

This isolated fixture exercises the real local engine, not the wire mock. It
checks the ranking key/projection schema, same-score ordering, transaction
idempotency and Query-only public projection, using synthetic identities and
static dummy credentials. No AWS account, production data or deployment.

On an approved isolated Linux test computer **without external ingress** (the
Java emulator may listen on a wildcard), install the checked project's usual
dependencies, have Java and Node available, and obtain the official DynamoDB
Local distribution from AWS's documented download endpoint. Pass the absolute
path of the verified archive:

    python3 -B quality/dynamodb-local/run_fixture.py /absolute/path/dynamodb_local.tar.gz

The launcher verifies the recorded SHA-256 and exact binary version 1.25.1,
does not fetch or install anything, admits only a new Java-owned ephemeral
port, and starts with telemetry disabled and a minimal environment. A different
archive is rejected before extraction. The passed path must be the official
archive, never a real database or credentials. The SDK client targets only
127.0.0.1 and blocks redirects; test storage is always in-memory. Cleanup
terminates the exact process; no persistent user data is removed.

This command is additional to the ordinary Verify checks, not evidence of
production-specific throughput, PITR, IAM, authenticated AWS access or release.
Do not use an existing server or a live endpoint as a substitute. The digest
was recorded from the official distribution, not asserted to be a signature.
If the official download changes, verify the new version independently before
changing the pin. No automatic hosted download or additional billed workflow
is introduced by this isolated test.
