# Runtime Lambda quota gate (read-only, #35)

Before creating a runtime change set, record current `aws sts get-caller-identity`
and `aws lambda get-account-settings --region ap-northeast-1` with the
same approved short-lived read-only identity. Bind raw results in protected JSON
as `{caller,region,captured_at,lambda_get_account_settings}`, with an RFC 3339
timestamp from the positive region-scoped read. Record no credentials. Invoke
`python3 infra/preflight/lambda_concurrency.py ACCOUNT held|nominal TEMPLATE EVIDENCE`
(substitute one stage, use the actual exact candidate CFN template).
Repeat immediately before approved change-set execution; no parallel reservations
during the critical section where possible. AWS can still reject if another
operator changes account capacity. Do not retry writes in a loop.

For explicit runtime held 0 and nominal 4 the quantity gate is
`UnreservedConcurrentExecutions >= minimum floor + requested reservation`.
It conservatively gives no credit for existing reservations or planned releases.
On HOLD, request the owner approve quota increase / reconcile current reserved
functions, not capacity removal from the runtime template. For the static demo,
its separate signing function's architecture and absence of triggers are assessed
separately; this gate must not allow omission for the authenticated runtime.

The API reports remaining quota, not the mandatory floor. The documented general
floor is [100](https://docs.aws.amazon.com/lambda/latest/api/API_PutFunctionConcurrency.html).
For the reported Tokyo failure stating minimum 10, use actual AWS evidence
corroborated with the same account, region and total quota in
`observed_unreserved_floor: {account,region,captured_at,concurrent_executions,minimum,origin}`,
where origin is `aws-lambda-rejection` or `aws-support`. The local parser
cannot verify the origin itself. Never infer the floor from a low quota or ask
for a write solely to learn it. Account settings must be within five minutes;
scoped floor evidence expires after 24 hours. PASS is capacity-only, not
proof of Lambda write permissions, CloudFormation acceptance or release approval.

### #569 protected capacity adapter

`check_release_headroom` binds same Tokyo/account evidence to the expected
session ARN before and after the observation, requires a chronological
read interval and a maximum age of five minutes. The caller must pin the
reviewed runtime/budget sources and resolve actual ScopeReady/FreezeEnabled
parameters using authorized evidence. This adapter does not collect AWS
data. The previous CLI is still an offline compatibility check.

A pending new FreezeRuntime in the same operation adds one to the
runtime reservation (held 0 or nominal 4); monitor-only does not.
An already-live reservation is already reflected in remaining unreserved
capacity and must not be counted again as pending or credited as new
headroom. Regional quota, remaining headroom, and real concurrent workload
are different values. Do not use the unapproved Tokyo request for 1,001.

### #599 owner-only Tokyo observation

The owner/main `Observe Tokyo Lambda headroom (read only)` workflow uses a
temporary session granting only `lambda:GetAccountSettings` in Tokyo and
checks its STS identity on either side of one observation. Public logs show
only 1,001 quota-target classification and four capacity scenarios using
the documented general floor of 100. Below that conservative threshold
does not by itself prove the provider rejects this account: a fresh scoped
floor observation can change the protected gate's decision. The snapshot
does not reserve slots, request quota, use request-level metrics, or allow
a runtime deployment; repeat the protected evidence check immediately
before an authorized release change. No raw account ARN, observed quotas,
or caller information are published.

### #601 quota request history before considering submission

The owner-only main workflow `Read Tokyo Lambda quota history (read only)`
identifies the account-level, non-global Lambda concurrent-executions quota
in Tokyo, then classifies existing requests at the 1,001 target. It holds
on incomplete pagination, missing metadata, mismatched caller or undefined
request status. Any open request blocks a duplicate, and a previous
approval not reflected in the current value is not permission to resubmit.
Only a fixed classification is public. AWS request identifiers, quota
values and caller metadata are not logged. No AWS write permission is used.

The first live quota history probe held with incomplete pages (#601).
#603 uses the exact account-level quota `L-B99A9384` indicated in the
[official AWS toolkit](https://github.com/aws/agent-toolkit-for-aws/blob/main/skills/core-skills/aws-serverless/references/concurrency.md),
then checks the actual provider response before reading only that quota's
history. A successful target confirmation and a complete history are
separate fixed statuses. This does not submit a request or prove approval.

### #605 owner-authorized request for Tokyo 1,001

The owner-only main dispatch `Request Tokyo Lambda concurrency 1001 (one time)`
accepts exactly the fixed phrase shown in the form. The temporary session
is limited to Tokyo and the exact account-level Lambda quota ARN. The
workflow reads the current quota and history again before calling
RequestServiceQuotaIncrease exactly once with CLI retries disabled. It
cannot grant a service-linked role, change IAM, change a Support plan,
set reservations, configure an AWS resource, or deploy software.
The standard Service Quotas path can open a quota support case
([AWS CLI](https://docs.aws.amazon.com/cli/latest/reference/service-quotas/request-service-quota-increase.html)).
An accepted response may be pending and does not change the verified
runtime headroom. Denial or an incomplete/uncertain response must not be
retried; first use the dedicated read-only history workflow and record its
outcome without publishing case IDs, raw quota values, or credentials.
