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

def check(account, stage, template, evidence, now, *, additional_reserved=0):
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
    require(type(additional_reserved) is int and additional_reserved in (0, 1), "ADDITIONAL_RESERVED")
    require(unreserved >= floor + desired + additional_reserved, "INSUFFICIENT_BUDGET_STOP_HEADROOM")
    return "CONCURRENCY_PREFLIGHT_ONLY"


def check_release_headroom(account, expected_arn, stage, runtime_template, *,
                           budget_phase, budget_template, evidence, now):
    """Bind protected evidence to one account/session, not deployment authority."""
    try:
        require(isinstance(account, str) and re.fullmatch(r"[0-9]{12}", account), "ACCOUNT")
        token = r"[A-Za-z0-9_+=,.@-]+"
        require(re.fullmatch(rf"arn:aws:sts::{account}:assumed-role/{token}/{token}",
                             expected_arn) is not None, "IDENTITY_CONFIG")
        require(evidence["caller"]["Arn"] == expected_arn and
                evidence["caller_after"]["Arn"] == expected_arn and
                evidence["caller_after"]["Account"] == account, "CALLER_MISMATCH")
        start, end = evidence["read_started_at"], evidence["captured_at"]
        require(fresh(start, now, 300) and fresh(end, now, 300) and
                datetime.fromisoformat(start.replace("Z", "+00:00")) <=
                datetime.fromisoformat(end.replace("Z", "+00:00")), "STALE_ACCOUNT_SETTINGS")
        require(budget_phase in ("not-in-operation", "monitor-only", "pending-freeze"), "BUDGET_PHASE")
        extra = 0
        if budget_phase == "not-in-operation":
            require(budget_template is None, "BUDGET_TEMPLATE")
        else:
            resources = budget_template["Resources"]
            functions = {key: val for key, val in resources.items() if val["Type"] == "AWS::Lambda::Function"}
            if budget_phase == "monitor-only":
                require({key: val["Type"] for key, val in resources.items()} == {
                         "ThresholdTopic": "AWS::SNS::Topic", "ThresholdTopicPolicy": "AWS::SNS::TopicPolicy",
                         "MonthlyBudget": "AWS::Budgets::Budget"}, "BUDGET_TEMPLATE")
            else:
                require(set(functions) == {"FreezeRuntime"}, "BUDGET_TEMPLATE")
                stop = functions["FreezeRuntime"]
                props = stop["Properties"]
                reservation = props["ReservedConcurrentExecutions"]
                require(stop.get("Condition") == "EnableFreeze" and
                        props.get("FunctionName") == {"Fn::Sub": "${AWS::StackName}-freeze"} and
                        type(reservation) is int and reservation == 1, "BUDGET_TEMPLATE")
                extra = 1
        return check(account, stage, runtime_template, evidence, now, additional_reserved=extra)
    except Hold:
        raise
    except (ValueError, TypeError, KeyError, AttributeError, OverflowError):
        raise Hold("INVALID_OR_MISSING_EVIDENCE") from None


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
