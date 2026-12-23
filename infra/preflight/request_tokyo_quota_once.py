"""One owner-authorized request for Tokyo Lambda concurrency 1001, never retry."""
import json
import os
import subprocess
import sys

import account_preflight as guard
import read_lambda_quota_request as history

CONFIRMATION = "REQUEST-TOKYO-LAMBDA-1001"
SESSION = "ipad-game-tokyo-quota-1001-once"
WRITE = ["aws", "--region", history.REGION, "--no-cli-pager", "--no-cli-auto-prompt",
         "--output", "json", "--cli-error-format", "json", "service-quotas",
         "request-service-quota-increase", "--service-code", "lambda", "--quota-code", history.QUOTA_CODE,
         "--desired-value", "1001", "--support-case-allowed"]


def submit():
    p = subprocess.run(WRITE, timeout=25, capture_output=True, check=False, text=True,
                       env={**os.environ, "AWS_MAX_ATTEMPTS": "1"})
    if p.returncode:
        try:
            error = json.loads(p.stderr, object_pairs_hook=guard._unique)
            code = error.get("Code")
        except (ValueError, TypeError, AttributeError):
            code = None
        if code in ("AccessDeniedException", "AccessDenied", "DependencyAccessDeniedException"):
            raise guard.Hold("QUOTA_REQUEST_DENIED_DO_NOT_RETRY")
        raise guard.Hold("QUOTA_REQUEST_UNCONFIRMED_DO_NOT_RETRY")
    history.require(not p.stderr.strip(), "QUOTA_REQUEST_UNCONFIRMED_DO_NOT_RETRY")
    return json.loads(p.stdout, object_pairs_hook=guard._unique)


def run(account, confirmation, check=history.observe, request=submit):
    history.require(confirmation == CONFIRMATION, "OWNER_SCOPE")
    before = check(account, session=SESSION)
    if before != "TOKYO_LAMBDA_QUOTA_HISTORY NO_TARGET_OR_OPEN_REQUEST_OBSERVED":
        return "HOLD CURRENT_QUOTA_OR_HISTORY_BLOCKS_REQUEST"
    response = request()
    received = response["RequestedQuota"]
    state = received.get("Status")
    history.require(received.get("ServiceCode") == "lambda" and received.get("QuotaCode") == history.QUOTA_CODE
                    and history.whole_number(received.get("DesiredValue"))
                    and received["DesiredValue"] == history.QUOTA_TARGET
                    and isinstance(received.get("Id"), str) and bool(received["Id"].strip())
                    and state in history.OPEN | history.CLOSED, "QUOTA_REQUEST_RECEIPT_UNCONFIRMED")
    if state in history.OPEN:
        return "TOKYO_LAMBDA_1001_REQUEST_RECEIVED_PENDING_NOT_APPLIED"
    if state == "APPROVED":
        return "TOKYO_LAMBDA_1001_REQUEST_APPROVED_VERIFY_EFFECTIVE_VALUE"
    return "HOLD QUOTA_REQUEST_TERMINAL_DO_NOT_RETRY"


def main():
    try:
        decision = run(os.environ["EXPECTED_ACCOUNT"], os.environ["OWNER_QUOTA_CONFIRMATION"])
        print(decision)
        return int(decision.startswith("HOLD "))
    except guard.Hold as exc:
        print(f"HOLD {exc}")
    except (ValueError, TypeError, KeyError, AttributeError, OSError, subprocess.SubprocessError, OverflowError):
        print("HOLD QUOTA_REQUEST_UNCONFIRMED_DO_NOT_RETRY")
    return 2


if __name__ == "__main__":
    sys.exit(main())
