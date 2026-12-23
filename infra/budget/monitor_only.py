"""Project the production budget baseline to a notification-only template."""
import json
from copy import deepcopy
from pathlib import Path

BASELINE = Path(__file__).with_name("baseline.json")
TAG_PARAMETER = "ProjectCostAllocationTagActive"
RESOURCE_TYPES = {
    "ThresholdTopic": "AWS::SNS::Topic",
    "ThresholdTopicPolicy": "AWS::SNS::TopicPolicy",
    "MonthlyBudget": "AWS::Budgets::Budget",
}


def project_monitor_only(baseline):
    resources = {key: deepcopy(baseline["Resources"][key]) for key in RESOURCE_TYPES}
    for key, kind in RESOURCE_TYPES.items():
        if resources[key]["Type"] != kind or resources[key]["Condition"] != "ScopeReady":
            raise ValueError(f"Unexpected monitor-only resource: {key}")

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
        "Resources": resources,
    }


if __name__ == "__main__":
    print(json.dumps(project_monitor_only(json.loads(BASELINE.read_text(encoding="utf-8"))), indent=2))
