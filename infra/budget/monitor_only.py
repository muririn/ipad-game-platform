"""Project the production budget baseline to a notification-only template."""
import json
from copy import deepcopy
from pathlib import Path

BASELINE = Path(__file__).with_name("baseline.json")
TAG_PARAMETER = "ProjectCostAllocationTagActive"
RESOURCE_TYPES = {"MonthlyBudget": "AWS::Budgets::Budget"}


def project_monitor_only(baseline):
    budget = deepcopy(baseline["Resources"]["MonthlyBudget"])
    if budget["Type"] != RESOURCE_TYPES["MonthlyBudget"] or budget["Condition"] != "ScopeReady":
        raise ValueError("Unexpected monitor-only resource: MonthlyBudget")

    # Initial delivery has no SNS dependency. Preserve the baseline's three direct
    # email recipients and reject any unexpected notification shape instead of
    # silently filtering unrelated recipients.
    notices = budget["Properties"]["NotificationsWithSubscribers"]
    expected_email = {"SubscriptionType": "EMAIL", "Address": {"Ref": "AlertEmail"}}
    legacy_sns = {"SubscriptionType": "SNS", "Address": {"Ref": "ThresholdTopic"}}
    if len(notices) != 3:
        raise ValueError("Unexpected notification count")
    for notice, threshold in zip(notices, (50, 80, 100), strict=True):
        if notice["Notification"] != {
            "NotificationType": "ACTUAL", "ComparisonOperator": "GREATER_THAN",
            "ThresholdType": "PERCENTAGE", "Threshold": threshold,
        } or notice["Subscribers"] != [expected_email] + ([legacy_sns] if threshold == 100 else []):
            raise ValueError("Unexpected notification contract")
        notice["Subscribers"] = [deepcopy(expected_email)]
    if budget.pop("DependsOn", None) != "ThresholdTopicPolicy":
        raise ValueError("Unexpected baseline budget dependency")

    alert_email = deepcopy(baseline["Parameters"]["AlertEmail"])
    if (alert_email.get("Type") != "String" or alert_email.get("NoEcho") is not True
            or "Default" in alert_email):
        raise ValueError("AlertEmail must remain a required NoEcho string")

    return {
        "AWSTemplateFormatVersion": baseline["AWSTemplateFormatVersion"],
        "Description": "Tokyo iPad game tagged spend notifications only; coverage not attested.",
        "Parameters": {
            "AlertEmail": alert_email,
            TAG_PARAMETER: {
                "Type": "String",
                "AllowedValues": ["true"],
                "Description": "Attest only that IpadGameBudgetScope is an active cost allocation key.",
            },
        },
        "Conditions": {"ScopeReady": {"Fn::And": [
            {"Fn::Equals": [{"Ref": "AWS::Region"}, "ap-northeast-1"]},
            {"Fn::Equals": [{"Ref": TAG_PARAMETER}, "true"]},
        ]}},
        "Resources": {"MonthlyBudget": budget},
    }


if __name__ == "__main__":
    print(json.dumps(project_monitor_only(json.loads(BASELINE.read_text(encoding="utf-8"))), indent=2))
