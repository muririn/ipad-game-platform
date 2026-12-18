"""Pure, fail-closed identity check for the approved offline budget candidate."""
import argparse
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path

MAX = 256 * 1024
MATCH = "MATCH_OFFLINE_CANDIDATE_ONLY; LIVE_AUTH_BILLING_STOP_UNVERIFIED"
APPROVED = {
    "budgetName": "ipad-game-monthly-cost-guard", "budgetType": "COST",
    "timeUnit": "MONTHLY", "tagFilter": "user:IpadGameBudgetScope$production",
    "currency": "USD", "limitCents": 1600, "includeTax": False,
    "region": "ap-northeast-1", "functionName": "ipad-game-platform-live-api",
}
TARGET = "arn:${AWS::Partition}:lambda:ap-northeast-1:${AWS::AccountId}:function:ipad-game-platform-live-api"
RELEASE_ROLES = ["ipad-game-github-release"]


class Hold(ValueError):
    pass


def demand(ok, label):
    if not ok:
        raise Hold(label)


def pairs(items):
    result = dict(items)
    demand(len(result) == len(items), "duplicate JSON key")
    return result


def _reject_constant(_):
    raise Hold("non-finite JSON value")


def parse(raw):
    demand(type(raw) is bytes and 0 < len(raw) <= MAX, "invalid or oversize input")
    return json.loads(raw.decode("utf-8", errors="strict"), object_pairs_hook=pairs,
                      parse_float=Decimal, parse_constant=_reject_constant)


def exact(actual, expected):
    return type(actual) is type(expected) and actual == expected


def canonical_candidate(raw):
    doc = parse(raw)
    res = doc["Resources"]
    block = res["MonthlyBudget"]
    demand(block["Type"] == "AWS::Budgets::Budget" and block["Condition"] == "ScopeReady", "budget resource scope")
    props = block["Properties"]
    budget = props["Budget"]
    limit = budget["BudgetLimit"]
    demand(type(limit["Amount"]) in (int, Decimal) and Decimal(limit["Amount"]) * 100 == 1600, "approved budget amount")
    demand(budget["CostFilters"] == {"TagKeyValue": [APPROVED["tagFilter"]]}, "dedicated tag only")
    for field, value in (
        ("BudgetName", APPROVED["budgetName"]), ("BudgetType", "COST"), ("TimeUnit", "MONTHLY"),
    ):
        demand(exact(budget[field], value), "approved budget metadata")
    demand(exact(limit["Unit"], "USD") and exact(budget["CostTypes"]["IncludeTax"], False), "currency/tax treatment")
    conditions = doc["Conditions"]
    demand(conditions["ScopeReady"] == {"Fn::And": [
        {"Fn::Equals": [{"Ref": "AWS::Region"}, APPROVED["region"]]},
        {"Fn::Equals": [{"Ref": "ProjectTagCoverageVerified"}, "true"]},
    ]}, "region/tag condition")
    demand("Default" not in doc["Parameters"]["ProjectTagCoverageVerified"] and
           doc["Parameters"]["FreezeEnabled"]["Default"] == "false", "approval and freeze defaults")
    demand(conditions["EnableFreeze"] == {"Fn::And": [
        {"Condition": "ScopeReady"}, {"Fn::Equals": [{"Ref": "FreezeEnabled"}, "true"]},
    ]}, "freeze condition")
    alerts = props["NotificationsWithSubscribers"]
    demand(type(alerts) is list and len(alerts) == 3, "notification count")
    for row, threshold in zip(alerts, (50, 80, 100)):
        event = row["Notification"]
        demand(type(event.get("Threshold")) is int and event == {
            "NotificationType": "ACTUAL", "ComparisonOperator": "GREATER_THAN",
            "ThresholdType": "PERCENTAGE", "Threshold": threshold,
        }, "approved notification thresholds")
        subscribers = [{"SubscriptionType": "EMAIL", "Address": {"Ref": "AlertEmail"}}]
        if threshold == 100:
            subscribers.append({"SubscriptionType": "SNS", "Address": {"Ref": "ThresholdTopic"}})
        demand(row["Subscribers"] == subscribers, "notification scope")
    runtime = res["FreezeRuntime"]
    action = res["FreezeRelease"]
    demand(runtime["Condition"] == action["Condition"] == "EnableFreeze", "freeze resource scope")
    demand(runtime["Properties"]["Environment"]["Variables"]["TARGET_ARN"] == {"Fn::Sub": TARGET}, "exact runtime target")
    freeze = action["Properties"]
    demand(freeze["BudgetName"] == {"Ref": "MonthlyBudget"} and freeze["ActionType"] == "APPLY_IAM_POLICY" and
           freeze["NotificationType"] == "ACTUAL" and freeze["ApprovalModel"] == "AUTOMATIC" and
           freeze["ActionThreshold"] == {"Type": "PERCENTAGE", "Value": 100}, "exact static release stop event")
    demand(action["Properties"]["Definition"]["IamActionDefinition"]["Roles"] == RELEASE_ROLES, "exact static release role")
    return {"templateSha256": sha256(raw).hexdigest(), **APPROVED}


def reconcile(raw, receipt):
    expected = canonical_candidate(raw)
    demand(type(receipt) is dict and set(receipt) == set(expected), "unknown or incomplete receipt fields")
    for field, value in expected.items():
        demand(exact(receipt[field], value), "receipt mismatch: " + field)
    return MATCH


def read_bounded(path):
    with path.open("rb") as handle:
        return handle.read(MAX + 1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("receipt", type=Path)
    args = parser.parse_args()
    try:
        print(reconcile(read_bounded(args.baseline), parse(read_bounded(args.receipt))))
    except Hold as exc:
        parser.exit(2, f"HOLD: {exc}\n")
    except (AttributeError, KeyError, TypeError, ValueError, ArithmeticError, OSError, RecursionError):
        parser.exit(2, "HOLD: malformed or unavailable input\n")


if __name__ == "__main__":
    main()
