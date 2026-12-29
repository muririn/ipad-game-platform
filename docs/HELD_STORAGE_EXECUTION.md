# First deployment: held Tokyo storage

Issue #621 provides the storage-only execution path. The apply workflow is owner-only, manual, and
serialized with the preview. Do not treat mock results as evidence of an AWS
deployment, of an approved distribution URL, or of working budget alerts.

## Preflight and apply

1. Synthesize the canonical main template before acquiring credentials. Verify
   the same repository, owner, workflow, exact commit, run, attempt, and recent
   successful preview from GitHub, then correlate that run with a unique
   successful AWS CloudTrail CreateChangeSet event. Bind the full stack and
   change-set ARNs to the current deployment attempt. Do not reuse earlier
   change sets just because the name or template matches.
2. A fresh preview may target only the named Tokyo storage stack, using the
   exact ID when it is an empty review placeholder. Stop on ambiguous inventory,
   another stack, existing resources, or an API rejection. Never send an update
   or delete request as a fallback. Inspect other pending change sets before
   enabling live execution: CloudFormation invalidates them when a change set
   executes. Do not silently supersede independent pending work.
3. Using the existing developer role with a target-limited session, verify
   the original template, exactly five additions, an empty review stack and
   the absence of the configured table and bucket. Reject any import,
   replacement, IAM changes, or enabled ingress. Use DO_NOTHING on stack
   creation failure to avoid automatic deletes. If creation fails and leaves
   partial resources, leave them in place and reconcile from read-only evidence.
4. Execute the exact verified change set with its deterministic request token
   once; disable SDK/CLI retries for the write. A timeout or malformed response
   is not evidence the write failed. Query the exact stack and events without
   executing again. A success requires the root CREATE_COMPLETE event carrying
   that token, five completed resources, DynamoDB deletion protection and PITR,
   private S3 policy and access block, and a deployed but disabled CloudFront
   distribution bound to the expected bucket and its OAC.
5. Keep public ingress, uploads, runtime, budget changes, and the Lambda quota
   request outside this operation. Record completion on the operational issue
   only after verifying actual AWS state. Report partial resources and residual
   costs separately; no part of this work guarantees a zero bill.

AWS references: [CreateChangeSet](https://docs.aws.amazon.com/AWSCloudFormation/latest/APIReference/API_CreateChangeSet.html)
and [ExecuteChangeSet](https://docs.aws.amazon.com/AWSCloudFormation/latest/APIReference/API_ExecuteChangeSet.html).
