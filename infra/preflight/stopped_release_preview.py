"""Prepare one fixed CloudFormation CREATE change set. Never execute it."""

import copy
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time

import release_change_set_inventory as scan

REGION = scan.REGION
STACK = scan.STACK
CHANGE = "stopped-bootstrap-v2"
OLD = "stopped-bootstrap-v1"
OLD_DIGEST = "3b49819abd4e60e6aa4f2fab5a222121e2b9c12d05cf0b68918eb785b23f45ba"
UUID = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
SESSION = "ipad-game-release-preview"
SOURCE = Path(__file__).resolve().parents[1] / "bootstrap/release-isolation/release-roles.json"
DIGEST = "0f04b60e9581889fc766a32049a649c51e0aac2c0a3788987ef4cc587405e0bf"
TYPES = {"StaticPublisher": "AWS::IAM::Role", "RuntimeIngest": "AWS::IAM::Role",
         "ReleaseStop": "AWS::IAM::ManagedPolicy"}
PARAMETERS = {"CreateReleaseRoles": "true", "ReleaseLatch": "stopped"}
OPERATIONS = {"get-caller-identity", "list-stacks", "list-change-sets",
              "create-change-set", "describe-change-set", "get-template", "list-stack-resources"}


def strict_json(text):
    def unique(items):
        obj = dict(items)
        if len(obj) != len(items):
            raise ValueError
        return obj
    return json.loads(text, object_pairs_hook=unique)


def additions(rows):
    if not isinstance(rows, list) or len(rows) != len(TYPES):
        return False
    found = {}
    for row in rows:
        item = row["ResourceChange"]
        key = item["LogicalResourceId"]
        if (row["Type"] != "Resource" or item["Action"] != "Add"
                or key in found or item.get("Replacement", "False") != "False"
                or item.get("ChangeSetId") or item.get("HookInvocationCount")
                or row.get("HookInvocationCount")):
            return False
        found[key] = item["ResourceType"]
    return found == TYPES


def parameters(rows):
    return (len(rows) == len(PARAMETERS)
            and all(not row.get("UsePreviousValue", False) for row in rows)
            and {row["ParameterKey"]: row["ParameterValue"] for row in rows} == PARAMETERS)


def get_json(invoke, service, operation, *args):
    result = invoke(service, operation, *args)
    if result.returncode:
        raise ValueError("Unexpected read result")
    return strict_json(result.stdout)


def arn_matches(arn, prefix):
    return isinstance(arn, str) and bool(re.fullmatch(re.escape(prefix) + UUID, arn))


def review_placeholder(invoke, account, expected_names, *, session=SESSION, bound_stack=None):
    """Return opaque IDs internally only, or reject any ambiguity."""
    arn = f"arn:aws:cloudformation:{REGION}:{account}:"
    identity = get_json(invoke, "sts", "get-caller-identity")
    if (identity["Account"] != account
            or identity["Arn"] != f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/{session}"):
        raise ValueError("Unexpected caller")
    if bound_stack is not None:
        if not arn_matches(bound_stack, arn + "stack/" + STACK + "/"):
            raise ValueError("Wrong stack identity")
        stacks = get_json(invoke, "cloudformation", "describe-stacks", "--stack-name", bound_stack)["Stacks"]
        if (not isinstance(stacks, list) or len(stacks) != 1 or stacks[0]["StackId"] != bound_stack
                or stacks[0]["StackName"] != STACK or stacks[0].get("RoleARN")):
            raise ValueError("No exact stack")
        v = stacks[0]
        stack_id, status, parent, root = v["StackId"], v["StackStatus"], v.get("ParentId"), v.get("RootId")
    else:
        query = f"StackSummaries[?StackName=='{STACK}' && StackStatus!='DELETE_COMPLETE']"
        rows = get_json(invoke, "cloudformation", "list-stacks", "--query",
                        query + ".[StackId,StackStatus,ParentId,RootId]")
        if rows == []:
            return None, {}
        if (not isinstance(rows, list) or len(rows) != 1 or not isinstance(rows[0], list)
                or len(rows[0]) != 4):
            raise ValueError("Unexpected stack inventory")
        stack_id, status, parent, root = rows[0]
    if status != "REVIEW_IN_PROGRESS" or parent is not None or root not in (None, stack_id):
        raise ValueError("Not an unstarted root")
    if not arn_matches(stack_id, arn + "stack/" + STACK + "/"):
        raise ValueError("Wrong stack identity")
    resources = get_json(invoke, "cloudformation", "list-stack-resources", "--stack-name",
                         stack_id, "--max-items", "1")
    if resources["StackResourceSummaries"] != [] or resources.get("NextToken"):
        raise ValueError("Existing or unobserved resources")
    candidates = get_json(invoke, "cloudformation", "list-change-sets", "--stack-name",
                          stack_id, "--max-items", "3")
    rows = candidates["Summaries"]
    if not isinstance(rows, list) or candidates.get("NextToken") or len(rows) != len(expected_names):
        raise ValueError("Unexpected candidates or incomplete list")
    found = {}
    for row in rows:
        name = row["ChangeSetName"]
        change_id = row["ChangeSetId"]
        if (name not in expected_names or name in found or row["StackId"] != stack_id
                or row["StackName"] != STACK or row["Status"] != "CREATE_COMPLETE"
                or row["ExecutionStatus"] != "AVAILABLE" or row.get("ParentChangeSetId")
                or row.get("RootChangeSetId") not in (None, change_id)
                or row.get("IncludeNestedStacks") or not arn_matches(change_id, arn + "changeSet/" + name + "/")):
            raise ValueError("Ambiguous candidate")
        found[name] = change_id
    if len({change_id.rsplit("/", 1)[1] for change_id in found.values()}) != len(found):
        raise ValueError("Duplicate candidate identity")
    return stack_id, found


def read_candidate(invoke, stack_id, change_id, name, expected_template, attempts, sleep, *, in_window=None):
    for _ in range(attempts):
        report = get_json(invoke, "cloudformation", "describe-change-set", "--stack-name", stack_id,
                          "--change-set-name", change_id, "--max-items", "4")
        if (report["StackId"] != stack_id or report["ChangeSetId"] != change_id
                or report["StackName"] != STACK or report["ChangeSetName"] != name
                or (in_window is not None and not in_window(report.get("CreationTime")))):
            return False
        if report["Status"] in ("CREATE_PENDING", "CREATE_IN_PROGRESS"):
            if attempts > 1:
                sleep(3)
            continue
        if (report["Status"] != "CREATE_COMPLETE" or report["ExecutionStatus"] != "AVAILABLE"
                or report.get("NextToken") or report.get("IncludeNestedStacks", False)
                or report.get("ParentChangeSetId") or report.get("RootChangeSetId") not in (None, change_id)
                or report.get("RoleARN") or report.get("RoleArn") or report.get("ImportExistingResources")
                or not parameters(report["Parameters"]) or not additions(report["Changes"])):
            return False
        body = get_json(invoke, "cloudformation", "get-template", "--stack-name", stack_id,
                        "--change-set-name", change_id, "--template-stage", "Original")["TemplateBody"]
        return (strict_json(body) if isinstance(body, str) else body) == expected_template
    return False


def prepare(invoke, account, sleep=time.sleep, *, replace=False):
    try:
        raw = SOURCE.read_bytes()
        if hashlib.sha256(raw).hexdigest() != DIGEST or not re.fullmatch(r"[0-9]{12}", account):
            return "HOLD_TEMPLATE_OR_ACCOUNT"
        expected_template = strict_json(raw)
        previous_stack, previous = None, {}
        if replace:
            old_template = copy.deepcopy(expected_template)
            del old_template["Resources"]["ReleaseStop"]["Properties"]["ManagedPolicyName"]
            pristine = (json.dumps(old_template, indent=2) + "\n").encode("utf-8")
            if hashlib.sha256(pristine).hexdigest() != OLD_DIGEST:
                return "HOLD_LEGACY_TEMPLATE"
            previous_stack, previous = review_placeholder(invoke, account, {OLD})
            if not previous_stack or not read_candidate(invoke, previous_stack, previous[OLD],
                                                        OLD, old_template, 1, sleep):
                return "HOLD_LEGACY_CANDIDATE"
        elif scan.inventory(invoke, account, session=SESSION) != "STACK_ABSENT":
            return "HOLD_STACK_NOT_PROVEN_ABSENT"
        created = invoke(
            "cloudformation", "create-change-set",
            "--stack-name", STACK, "--change-set-name", CHANGE,
            "--change-set-type", "CREATE", "--client-token", "stopped-" + DIGEST[:32],
            "--template-body", "file://" + str(SOURCE),
            "--capabilities", "CAPABILITY_NAMED_IAM",
            "--parameters", "ParameterKey=CreateReleaseRoles,ParameterValue=true",
            "ParameterKey=ReleaseLatch,ParameterValue=stopped")
        if created.returncode:
            return "HOLD_CREATE_RESULT"
        ids = strict_json(created.stdout)
        stack_id, change_id = ids["StackId"], ids["Id"]
        arn = f"arn:aws:cloudformation:{REGION}:{account}:"
        if (not arn_matches(stack_id, arn + "stack/" + STACK + "/")
                or not arn_matches(change_id, arn + "changeSet/" + CHANGE + "/")
                or (replace and stack_id != previous_stack)):
            return "HOLD_CREATE_IDENTITY"
        if not read_candidate(invoke, stack_id, change_id, CHANGE, expected_template, 8, sleep):
            return "HOLD_NEW_CANDIDATE"
        if replace:
            latest_stack, candidates = review_placeholder(invoke, account, {OLD, CHANGE})
            if latest_stack != stack_id or candidates != {**previous, CHANGE: change_id}:
                return "HOLD_CANDIDATES_CHANGED"
        return "STOPPED_PREVIEW_VERIFIED_NOT_EXECUTED"
    except (KeyError, TypeError, ValueError, IndexError, AttributeError, OSError, subprocess.TimeoutExpired):
        return "HOLD_INVALID_RESPONSE"


def run():
    def invoke(service, operation, *args):
        if operation not in OPERATIONS or service not in ("sts", "cloudformation"):
            raise ValueError
        return subprocess.run([
            "aws", "--no-cli-pager", "--no-cli-auto-prompt", "--region", REGION,
            "--output", "json", service, operation, *args],
            capture_output=True, text=True, timeout=12,
            env={**os.environ, "AWS_MAX_ATTEMPTS": "1"})

    mode = os.getenv("PREVIEW_MODE")
    if mode not in ("empty-stack", "verified-v1-replacement"):
        print("HOLD_MODE")
        return 1
    value = prepare(invoke, os.getenv("EXPECTED_ACCOUNT", ""), replace=mode == "verified-v1-replacement")
    print(value)
    return int(value.startswith("HOLD"))


if __name__ == "__main__":
    raise SystemExit(run())
