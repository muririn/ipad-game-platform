"""One-time execution of the separately verified stopped-bootstrap preview."""
from datetime import datetime
import hashlib
import os
import subprocess
import sys
import time

import apply_stopped_release as old
import stopped_release_preview as preview

PREVIEW_RUN = "51353241737"
START = "2026-12-23T14:14:39Z"
END = "2026-12-23T14:14:56Z"
SESSION = "ipad-game-stopped-admin-51353241737"


def moment(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def in_window(value):
    if not isinstance(value, str):
        return False
    try:
        return moment(START) <= moment(value) <= moment(END)
    except (ValueError, TypeError):
        return False


def approved_audit(invoke, account, stack, change):
    rows = preview.get_json(
        invoke, "cloudtrail", "lookup-events", "--lookup-attributes",
        "AttributeKey=EventName,AttributeValue=CreateChangeSet",
        "--start-time", START, "--end-time", END, "--max-items", "25",
    )
    if rows.get("NextToken") or not isinstance(rows.get("Events"), list):
        return False
    actor = f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/{preview.SESSION}"
    matched = []
    for row in rows["Events"]:
        event = preview.strict_json(row["CloudTrailEvent"])
        req = event.get("requestParameters") or {}
        out = event.get("responseElements") or {}
        if not (event.get("eventSource") == "cloudformation.amazonaws.com"
                and event.get("eventName") == "CreateChangeSet"
                and event.get("recipientAccountId") == account
                and event.get("awsRegion") == preview.REGION
                and in_window(event.get("eventTime"))
                and (event.get("userIdentity") or {}).get("arn") == actor
                and req.get("stackName") == preview.STACK
                and req.get("changeSetName") == preview.CHANGE
                and req.get("clientToken") == "stopped-" + preview.DIGEST[:32]):
            continue
        ids = [out[key] for key in ("id", "Id", "changeSetId", "ChangeSetId") if key in out]
        matched.append(
            not event.get("errorCode") and not event.get("errorMessage")
            and all(req[key] == "CREATE" for key in ("changeSetType", "ChangeSetType") if key in req)
            and all(out[key] == stack for key in ("stackId", "StackId") if key in out)
            and bool(ids) and all(item == change for item in ids)
        )
    return matched == [True]


def check_change(invoke, account, stack, change, body):
    return preview.read_candidate(invoke, stack, change, preview.CHANGE, body, 1, lambda _: None,
                                  in_window=in_window)


def live_status(invoke, stack):
    rows = preview.get_json(invoke, "cloudformation", "describe-stacks", "--stack-name", stack)["Stacks"]
    if (len(rows) != 1 or rows[0]["StackId"] != stack or rows[0]["StackName"] != preview.STACK
            or rows[0].get("RoleARN")):
        raise ValueError("unexpected stack")
    return rows[0]["StackStatus"]


def failure_labels(invoke, stack):
    rows = preview.get_json(invoke, "cloudformation", "describe-stack-events",
                            "--stack-name", stack, "--max-items", "25")["StackEvents"]
    return sorted({f"{r['LogicalResourceId']} {r['ResourceStatus']} {old.reason_code(r.get('ResourceStatusReason'))}"
                   for r in rows if r.get("StackId") == stack and r.get("LogicalResourceId") in preview.TYPES
                   and r.get("ResourceStatus") in {"CREATE_FAILED", "DELETE_FAILED"}})


def run_once(invoke, account, sleep=time.sleep, emit=print):
    body = old.template()
    stack, candidates = preview.review_placeholder(invoke, account, {preview.CHANGE}, session=SESSION)
    if not stack or set(candidates) != {preview.CHANGE}:
        return "HOLD_FRESH_PREVIEW_NOT_FOUND"
    change = candidates[preview.CHANGE]
    if not approved_audit(invoke, account, stack, change):
        return "HOLD_FRESH_PREVIEW_AUDIT"
    if not check_change(invoke, account, stack, change, body):
        return "HOLD_FRESH_PREVIEW_SHAPE"
    roles, stop = old.iam_targets(account, body)
    current = preview.review_placeholder(invoke, account, {preview.CHANGE}, session=SESSION, bound_stack=stack)
    if (current != (stack, candidates) or not old.absence(invoke, roles, stop)
            or not check_change(invoke, account, stack, change, body)):
        return "HOLD_FRESH_PREVIEW_CHANGED_OR_IAM_PRESENT"
    emit("FRESH_PREVIEW_BOUND; THREE STOPPED RESOURCES ONLY")
    result = invoke("cloudformation", "execute-change-set", "--stack-name", stack,
                    "--change-set-name", change, "--client-request-token",
                    "stopped-admin-" + hashlib.sha256(change.encode()).hexdigest()[:32])
    if result.returncode:
        return "HOLD_EXECUTION_UNKNOWN_DO_NOT_RETRY"
    emit("FRESH_STOPPED_APPLY_ACCEPTED")
    for _ in range(45):
        state = live_status(invoke, stack)
        if state in {"REVIEW_IN_PROGRESS", "CREATE_IN_PROGRESS"}:
            sleep(5)
            continue
        if state != "CREATE_COMPLETE":
            for label in failure_labels(invoke, stack):
                emit(label)
            return "HOLD_FRESH_APPLY_NOT_COMPLETE"
        for _ in range(4):
            if old.stopped_readback(invoke, account, body, stack):
                return "FRESH_BOOTSTRAP_STOPPED_VERIFIED"
            sleep(5)
        return "HOLD_FRESH_STOPPED_READBACK"
    return "HOLD_FRESH_APPLY_PENDING_DO_NOT_RETRY"


def main():
    def invoke(service, operation, *args):
        if operation not in old.SAFE.get(service, ()):
            raise ValueError("unapproved operation")
        return subprocess.run(
            ["aws", "--no-cli-pager", "--no-cli-auto-prompt", "--region", preview.REGION,
             "--output", "json", service, operation, *args],
            capture_output=True, text=True, timeout=20, env={**os.environ, "AWS_MAX_ATTEMPTS": "1"},
        )
    try:
        result = run_once(invoke, os.environ["EXPECTED_ACCOUNT"])
    except (KeyError, TypeError, ValueError, IndexError, AttributeError, OSError, subprocess.SubprocessError):
        result = "HOLD_FRESH_BOOTSTRAP_UNVERIFIED_DO_NOT_RETRY"
    print(result)
    return int(result != "FRESH_BOOTSTRAP_STOPPED_VERIFIED")


if __name__ == "__main__":
    sys.exit(main())
