"""Prepare one fixed CloudFormation CREATE change set. Never execute it."""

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
SESSION = "ipad-game-release-preview"
SOURCE = Path(__file__).resolve().parents[1] / "bootstrap/release-isolation/release-roles.json"
DIGEST = "0f04b60e9581889fc766a32049a649c51e0aac2c0a3788987ef4cc587405e0bf"
TYPES = {"StaticPublisher": "AWS::IAM::Role", "RuntimeIngest": "AWS::IAM::Role",
         "ReleaseStop": "AWS::IAM::ManagedPolicy"}
PARAMETERS = {"CreateReleaseRoles": "true", "ReleaseLatch": "stopped"}
OPERATIONS = {"get-caller-identity", "list-stacks", "list-change-sets",
              "create-change-set", "describe-change-set", "get-template"}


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


def prepare(invoke, account, sleep=time.sleep):
    try:
        raw = SOURCE.read_bytes()
        if hashlib.sha256(raw).hexdigest() != DIGEST:
            return "HOLD_TEMPLATE"
        expected_template = strict_json(raw)
        if scan.inventory(invoke, account, session=SESSION) != "STACK_ABSENT":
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
        uuid = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
        if not (re.fullmatch(re.escape(arn + "stack/" + STACK + "/") + uuid, stack_id)
                and re.fullmatch(re.escape(arn + "changeSet/" + CHANGE + "/") + uuid, change_id)):
            return "HOLD_CREATE_IDENTITY"
        for _ in range(8):
            result = invoke("cloudformation", "describe-change-set",
                            "--stack-name", stack_id, "--change-set-name", change_id,
                            "--max-items", "4")
            if result.returncode:
                return "HOLD_DESCRIBE_RESULT"
            report = strict_json(result.stdout)
            if (report["StackId"] != stack_id or report["ChangeSetId"] != change_id
                    or report["StackName"] != STACK or report["ChangeSetName"] != CHANGE):
                return "HOLD_DESCRIBE_IDENTITY"
            if report["Status"] in ("CREATE_PENDING", "CREATE_IN_PROGRESS"):
                sleep(3)
                continue
            if (report["Status"] != "CREATE_COMPLETE" or report["ExecutionStatus"] != "AVAILABLE"
                    or report.get("NextToken") or report.get("IncludeNestedStacks", False)
                    or not parameters(report["Parameters"]) or not additions(report["Changes"])):
                return "HOLD_PREVIEW_SCOPE"
            result = invoke("cloudformation", "get-template", "--stack-name", stack_id,
                            "--change-set-name", change_id, "--template-stage", "Original")
            if result.returncode:
                return "HOLD_TEMPLATE_READBACK"
            body = strict_json(result.stdout)["TemplateBody"]
            if isinstance(body, str):
                body = strict_json(body)
            return "STOPPED_PREVIEW_VERIFIED_NOT_EXECUTED" if body == expected_template else "HOLD_TEMPLATE_READBACK"
        return "HOLD_PREVIEW_PENDING"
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

    value = prepare(invoke, os.getenv("EXPECTED_ACCOUNT", ""))
    print(value)
    return int(value.startswith("HOLD"))


if __name__ == "__main__":
    raise SystemExit(run())
