# Held ZIP storage: one separately approved update

Issue #692 supports parent #570. The Tokyo stack already contains the five held
resources. This operation adds **only** the private runtime ZIP bucket and its
TLS-only deny policy. CloudFront stays disabled; there is no upload, API,
IAM-policy attachment, public endpoint or change to existing application data.

## Before dispatch

- Review the exact main SHA and successful verification, including the offline
  byte-pinned template comparison. Obtain separate approval for the two
  additions; prior approval for initial storage does not cover them.
- Run “Apply held ZIP storage (two private additions only)” on main as the
  repository owner, once, with that SHA and `add-held-zip-only`.
- The existing short-lived developer role is narrowed to the target stack,
  the exact change-set name and the ZIP bucket. If the existing role or another
  policy layer denies the request, stop without trying a broader role.

## Evidence and recovery

Before any write, the job compares the live Original template structurally
against the local JSON whose file bytes were pinned above. A mismatch stops
execution; the formatted file hash itself is not the live JSON fingerprint.

The job builds one UPDATE change set without importing or nesting resources.
It rejects other candidates, any modification or replacement, or an original
template mismatch. It then sends one ExecuteChangeSet with a unique client
token. Success requires the matching UPDATE_COMPLETE event, unchanged physical
IDs for the original five, disabled distribution, and live S3 checks for
public-access blocking, versioning, encryption, ownership and TLS-only policy.

If there is no confirmed readback, do not rerun, delete a candidate, or apply
again. Inspect the same stack and token read-only; a delay or an ambiguous
response does not prove failure. There is no automatic cleanup of an unused
change set or rollback by the operator. Any corrective action needs its own scope.

Reference: [CloudFormation IAM service authorization](https://docs.aws.amazon.com/service-authorization/latest/reference/list_awscloudformation.html).
