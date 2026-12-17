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
