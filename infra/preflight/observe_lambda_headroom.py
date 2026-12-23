"""An AWS read-only capacity snapshot, not launch clearance."""
from datetime import datetime, timezone
import json
import os
import re
import subprocess
import sys

import account_preflight as guard
from lambda_concurrency import REGION, integer

SESSION = "ipad-game-tokyo-lambda-headroom"
FLOOR = 100
QUOTA_TARGET = 1001
OPERATIONS = {("sts", "get-caller-identity"), ("lambda", "get-account-settings")}


def require(ok, key):
    if not ok:
        raise guard.Hold(key)


def aws(service, operation):
    require((service, operation) in OPERATIONS, "READ_SCOPE")
    result = subprocess.run(
        ["aws", "--region", REGION, "--no-cli-pager", "--no-cli-auto-prompt",
         "--output", "json", service, operation], capture_output=True, text=True,
        timeout=25, check=False, env={**os.environ, "AWS_MAX_ATTEMPTS": "1"},
    )
    require(result.returncode == 0 and not result.stderr.strip()
            and len(result.stdout.encode("utf-8")) <= 65536, "READ_UNCONFIRMED")
    return json.loads(result.stdout, object_pairs_hook=guard._unique)


def get_now():
    return datetime.now(timezone.utc)


def observe(account, invoke=aws, now=get_now):
    require(isinstance(account, str) and re.fullmatch(r"[0-9]{12}", account), "ACCOUNT")
    expected = f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/{SESSION}"
    start = now()
    first = invoke("sts", "get-caller-identity")
    require(first.get("Account") == account and first.get("Arn") == expected, "CALLER_SCOPE")
    data = invoke("lambda", "get-account-settings")
    last = invoke("sts", "get-caller-identity")
    require(last.get("Account") == account and last.get("Arn") == expected and
            first.get("UserId") and last.get("UserId") == first["UserId"], "CALLER_DRIFT")
    end = now()
    require(start.tzinfo is not None and end.tzinfo is not None and
            0 <= (end - start).total_seconds() <= 300, "OBSERVATION_INTERVAL")
    limits = data["AccountLimit"]
    quota = limits["ConcurrentExecutions"]
    available = limits["UnreservedConcurrentExecutions"]
    require(integer(quota) and quota > 0 and integer(available) and available <= quota, "INVALID_LIMITS")
    status = "AT_OR_ABOVE_1001" if quota >= QUOTA_TARGET else "BELOW_1001"
    scenarios = {"HELD_0": 0, "RUNTIME_4": 4, "HELD_WITH_STOP_1": 1, "RUNTIME_WITH_STOP_5": 5}
    return (f"TOKYO_QUOTA_TARGET {status}",
            *(f"TOKYO_HEADROOM {key} " + ("PASSES_GENERAL_FLOOR" if available >= FLOOR + addition
                                          else "BELOW_GENERAL_FLOOR_OR_NEEDS_SCOPED_EVIDENCE")
              for key, addition in scenarios.items()))


def main():
    try:
        for result in observe(os.environ["EXPECTED_ACCOUNT"]):
            print(result)
        return 0
    except guard.Hold as exc:
        print(f"HOLD {exc}")
    except (ValueError, TypeError, KeyError, AttributeError, OSError, subprocess.SubprocessError):
        print("HOLD OBSERVATION_UNCONFIRMED")
    return 2


if __name__ == "__main__":
    sys.exit(main())
