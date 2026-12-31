"""Offline contract for isolating the legacy CI role; no AWS requests."""
import json
from pathlib import Path
import re

STACK = "ipad-game-dev-bootstrap"
TEMPLATE = Path(__file__).with_name("ipad-game-developer-bootstrap.json")
KEYS = {"DevelopmentEnabled", "ProjectDeploymentEnabled", "ProjectAdministratorEnabled"}
AFTER = dict.fromkeys(KEYS, "false")
ALLOWED = {"AssumeRolePolicyDocument", "ManagedPolicyArns", "Policies"}


def need(ok):
    if not ok:
        raise ValueError("HOLD_LEGACY_ROLE_PREVIEW")


def parameters(raw):
    need(type(raw) is list and len(raw) == 3)
    result = {}
    for p in raw:
        k, v = p["ParameterKey"], p["ParameterValue"]
        need(k not in result and type(v) is str)
        result[k] = v
    return result


def check_preview(account, region, expected_before, current, preview, current_template, preview_template):
    """Verify exact captured metadata. The inputs are not themselves authentication."""
    need(type(account) is str and re.fullmatch(r"[0-9]{12}", account) is not None)
    need(type(region) is str and re.fullmatch(r"[a-z]{2}-[a-z]+-[1-9][0-9]*", region) is not None)
    need(type(expected_before) is dict and expected_before.keys() == KEYS
         and expected_before.get("DevelopmentEnabled") == "true"
         and expected_before.get("ProjectAdministratorEnabled") == "true"
         and expected_before.get("ProjectDeploymentEnabled") in ("true", "false"))
    stack_prefix = f"arn:aws:cloudformation:{region}:{account}:stack/{STACK}/"
    stack_id = current["StackId"]
    need(type(stack_id) is str and stack_id.startswith(stack_prefix)
         and re.fullmatch(r"[A-Za-z0-9-]+", stack_id.removeprefix(stack_prefix)) is not None)
    need(current["StackName"] == preview["StackName"] == STACK
         and preview["StackId"] == stack_id
         and not current.get("RoleARN")
         and current["StackStatus"] in {"CREATE_COMPLETE", "UPDATE_COMPLETE"}
         and preview["Status"] == "CREATE_COMPLETE" and preview["ExecutionStatus"] == "AVAILABLE"
         and not preview.get("NextToken") and preview.get("IncludeNestedStacks", False) is False
         and not preview.get("ParentChangeSetId"))
    cs_prefix = f"arn:aws:cloudformation:{region}:{account}:changeSet/"
    need(type(preview["ChangeSetId"]) is str and preview["ChangeSetId"].startswith(cs_prefix)
         and re.fullmatch(r"ipad-close-ci-[a-z0-9-]+/[A-Za-z0-9-]+",
                          preview["ChangeSetId"].removeprefix(cs_prefix)) is not None)
    need(parameters(current["Parameters"]) == expected_before and parameters(preview["Parameters"]) == AFTER)
    checked = json.loads(TEMPLATE.read_text(encoding="utf-8"))
    need(current_template == preview_template == checked)
    changes = preview["Changes"]
    need(type(changes) is list and len(changes) == 1 and changes[0]["Type"] == "Resource")
    role = changes[0]["ResourceChange"]
    need(role["LogicalResourceId"] == "DeveloperRole" and role["ResourceType"] == "AWS::IAM::Role"
         and role["PhysicalResourceId"] == "ipad-game-github-developer"
         and role["Action"] == "Modify" and role["Replacement"] == "False"
         and role["Scope"] == ["Properties"] and not role.get("ChangeSetId"))
    details = role["Details"]
    need(type(details) is list and bool(details))
    for detail in details:
        target = detail["Target"]
        need(target["Attribute"] == "Properties" and target["Name"] in ALLOWED
             and target["RequiresRecreation"] == "Never")
    need({d["Target"]["Name"] for d in details} == ALLOWED)
    return "MATCH_LEGACY_ROLE_PREVIEW_ONLY"
