# Tokyo structured incident signal routing (offline candidate)
Generate a template with `python3 make.py`. Deploy only as a separate reviewed stage
after the fixed runtime log group and dedicated bounded `ipad-game-incident-intake:live`
alias exist; this does not create the worker, credentials, outbound transport, IAM
role or secrets. The selected runtime producer must write only bounded, structured,
server-validated `{schema:"ipad-game.incident.v1",code,severity}` messages as
top-level JSON. Do not use a raw-log subscription. Only four existing catalog
codes paired with warning/error can increment a fixed metric. No dimensions or
free-form fields are propagated. EventBridge restricts the exact account, alarm
ARN, region and ALARM state; the worker receives static code/severity and AWS
event ID/time only. Invocation allows exact EventBridge rule on a qualified alias.

This is a bounded notification hint, not per-event delivery: a persistent ALARM
does not re-send each period. The worker must deduplicate, get closed five-minute
`Sum` buckets from the exact fixed metric, and reconcile fully closed windows
on a bounded schedule, independently of notification receipt. A synthetic test
should prove exactly 10 counts, one Issue, no raw log or identity fields. Do not
grant CloudWatch Logs reads to that worker. Implement and review all worker IAM,
destination policy, API rate limits and receipt/outbox rules separately.

Costs: maximum eight fixed custom metrics and eight standard-resolution alarms,
no new log retention, no dimensions/high-cardinality or high-resolution metrics.
Deploy only after Tokyo cost/budget review. Not evidence of live collection or
Issue creation. Removal disables the routes; it does not modify player resources.
