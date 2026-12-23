"""Read Tokyo account-level Lambda quota and prior requests; never submit."""
import json
import math
import os
import re
import subprocess
import sys

import account_preflight as guard
from observe_lambda_headroom import QUOTA_TARGET, REGION, require

SESSION = "ipad-game-tokyo-quota-history"
QUOTA_CODE = "L-B99A9384"
OPS = {("sts", "get-caller-identity"), ("service-quotas", "get-service-quota"),
       ("service-quotas", "list-requested-service-quota-change-history-by-quota")}
OPEN = {"PENDING", "CASE_OPENED"}
CLOSED = {"APPROVED", "DENIED", "CASE_CLOSED", "NOT_APPROVED", "INVALID_REQUEST"}


def invoke(service, operation, *args):
    require((service, operation) in OPS, "READ_SCOPE")
    p = subprocess.run(["aws", "--region", REGION, "--no-cli-pager", "--no-cli-auto-prompt",
                        "--output", "json", service, operation, *args], capture_output=True,
                       text=True, timeout=30, check=False, env={**os.environ, "AWS_MAX_ATTEMPTS": "1"})
    require(p.returncode == 0 and not p.stderr.strip() and len(p.stdout.encode("utf-8")) <= 262144,
            "QUOTA_READ_UNCONFIRMED")
    return json.loads(p.stdout, object_pairs_hook=guard._unique)


def list_complete(doc, field, max_count):
    require(isinstance(doc, dict) and not doc.get("NextToken") and not doc.get("nextToken") and
            isinstance(doc.get(field), list) and len(doc[field]) <= max_count, "QUOTA_PAGES_INCOMPLETE")
    return doc[field]


def whole_number(value):
    return type(value) in (int, float) and math.isfinite(value) and value >= 1 and int(value) == value


def observe(account, aws=invoke, emit=lambda _: None, *, session=SESSION):
    require(isinstance(account, str) and re.fullmatch(r"[0-9]{12}", account), "ACCOUNT")
    require(session in (SESSION, "ipad-game-tokyo-quota-1001-once"), "SESSION_SCOPE")
    expected = f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/{session}"
    first = aws("sts", "get-caller-identity")
    require(first.get("Account") == account and first.get("Arn") == expected and first.get("UserId"), "CALLER_SCOPE")
    try:
        response = aws("service-quotas", "get-service-quota", "--service-code", "lambda", "--quota-code", QUOTA_CODE)
    except guard.Hold:
        raise guard.Hold("QUOTA_CURRENT_READ_UNCONFIRMED") from None
    q = response.get("Quota")
    require(isinstance(q, dict) and isinstance(q.get("QuotaName"), str) and
            q["QuotaName"].casefold() == "concurrent executions" and q.get("QuotaCode") == QUOTA_CODE,
            "QUOTA_TARGET_NOT_CONFIRMED")
    code = QUOTA_CODE
    require(isinstance(code, str) and re.fullmatch(r"L-[A-Z0-9]+", code) and
            q.get("QuotaArn") == f"arn:aws:servicequotas:{REGION}:{account}:lambda/{code}" and
            q.get("ServiceCode") == "lambda" and q.get("GlobalQuota") is False and
            q.get("QuotaAppliedAtLevel", "ACCOUNT") == "ACCOUNT" and not q.get("ErrorReason") and
            type(q.get("Adjustable")) is bool and whole_number(q.get("Value")), "QUOTA_TARGET_SCOPE")
    emit("TOKYO_LAMBDA_QUOTA_CURRENT_SCOPE_CONFIRMED")
    try:
        response = aws("service-quotas", "list-requested-service-quota-change-history-by-quota",
                       "--service-code", "lambda", "--quota-code", code, "--quota-requested-at-level",
                       "ACCOUNT", "--max-items", "100")
    except guard.Hold:
        raise guard.Hold("QUOTA_HISTORY_READ_UNCONFIRMED") from None
    try:
        rows = list_complete(response, "RequestedQuotas", 100)
    except guard.Hold:
        raise guard.Hold("QUOTA_HISTORY_PAGES_INCOMPLETE") from None
    last = aws("sts", "get-caller-identity")
    require(last.get("Account") == account and last.get("Arn") == expected and last.get("UserId") == first["UserId"],
            "CALLER_DRIFT")
    target_states, any_open = set(), False
    for row in rows:
        status, desired = row.get("Status"), row.get("DesiredValue")
        require(row.get("ServiceCode") == "lambda" and row.get("QuotaCode") == code
                and row.get("QuotaRequestedAtLevel", "ACCOUNT") == "ACCOUNT"
                and status in OPEN | CLOSED and whole_number(desired), "QUOTA_HISTORY_SCOPE")
        any_open |= status in OPEN
        if desired == QUOTA_TARGET:
            target_states.add(status)
    if q["Value"] >= QUOTA_TARGET:
        result = "ALREADY_AT_OR_ABOVE_TARGET"
    elif any_open:
        result = "TARGET_OPEN" if target_states & OPEN else "OTHER_REQUEST_OPEN"
    elif "APPROVED" in target_states:
        result = "TARGET_HISTORY_APPROVED_NOT_REFLECTED"
    elif target_states:
        result = "TARGET_HISTORICAL_CLOSED"
    elif not q["Adjustable"]:
        result = "TARGET_NOT_ADJUSTABLE"
    else:
        result = "NO_TARGET_OR_OPEN_REQUEST_OBSERVED"
    return "TOKYO_LAMBDA_QUOTA_HISTORY " + result


def main():
    try:
        print(observe(os.environ["EXPECTED_ACCOUNT"], emit=print))
        return 0
    except guard.Hold as exc:
        print(f"HOLD {exc}")
    except (ValueError, TypeError, KeyError, AttributeError, OSError, subprocess.SubprocessError, OverflowError):
        print("HOLD QUOTA_HISTORY_UNCONFIRMED")
    return 2


if __name__ == "__main__":
    sys.exit(main())
