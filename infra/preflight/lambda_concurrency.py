"""Read-only AWS Lambda concurrency guard, never deploy authority."""
import json
import re
import sys
from datetime import datetime, timedelta, timezone

REGION = "ap-northeast-1"
FUNCTION = "ipad-game-platform-live-api"

class Hold(ValueError):
    pass

def require(ok, reason):
    if not ok:
        raise Hold(reason)

def integer(n):
    return type(n) is int and n >= 0

def fresh(t, now, seconds):
    stamp = datetime.fromisoformat(t.replace("Z", "+00:00"))
    return stamp.tzinfo is not None and timedelta(0) <= now - stamp <= timedelta(seconds=seconds)

def check(account, stage, template, evidence, now):
    require(isinstance(account, str) and re.fullmatch(r"[0-9]{12}", account), "ACCOUNT")
    require(evidence["caller"]["Account"] == account and evidence["region"] == REGION, "SCOPE")
    require(fresh(evidence["captured_at"], now, 300), "STALE_ACCOUNT_SETTINGS")
    require(stage in ("held", "nominal"), "STAGE")
    desired = {"held": 0, "nominal": 4}[stage]
    functions = [r["Properties"] for r in template["Resources"].values()
                 if r["Type"] == "AWS::Lambda::Function"]
    require(len(functions) == 1 and functions[0]["FunctionName"] == FUNCTION, "FUNCTION_SCOPE")
    actual = functions[0].get("ReservedConcurrentExecutions")
    require(type(actual) is int and actual == desired, "TEMPLATE_RESERVATION")
    limits = evidence["lambda_get_account_settings"]["AccountLimit"]
    total, unreserved = limits["ConcurrentExecutions"], limits["UnreservedConcurrentExecutions"]
    require(integer(total) and total > 0 and integer(unreserved) and unreserved <= total, "ACCOUNT_LIMITS")
    # The GetAccountSettings response does not include the provider's unreserved floor.
    # Use the documented general floor unless a fresh scoped observation gives us the actual floor.
    floor = 100
    observed = evidence.get("observed_unreserved_floor")
    if observed is not None:
        require(observed["account"] == account and observed["region"] == REGION and
                observed["concurrent_executions"] == total and
                fresh(observed["captured_at"], now, 86400) and
                observed["origin"] in ("aws-lambda-rejection", "aws-support") and
                integer(observed["minimum"]) and observed["minimum"] > 0, "FLOOR_EVIDENCE")
        floor = observed["minimum"]
    # Conservative: no credit for a function being updated or deleted, or for other
    # parallel changes. An already allocated reservation can be reviewed separately.
    require(total >= floor and unreserved >= floor + desired, "INSUFFICIENT_UNRESERVED_CONCURRENCY")
    return "CONCURRENCY_PREFLIGHT_ONLY"

def main(argv):
    try:
        account, stage, template, evidence = argv
        def load(path):
            with open(path, encoding="utf-8") as f:
                return json.load(f)
        print(check(account, stage, load(template), load(evidence), datetime.now(timezone.utc)))
        return 0
    except Hold as exc:
        print("HOLD: " + str(exc), file=sys.stderr)
    except (ValueError, TypeError, KeyError, OSError, AttributeError, OverflowError):
        print("HOLD: INVALID_OR_MISSING_EVIDENCE", file=sys.stderr)
    return 2
if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
