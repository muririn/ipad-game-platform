"""A fixed, read-only release stack check; output is one public-safe enum."""

import json
import os
import re
import subprocess

STACK = "ipad-game-release-isolation"
REGION = "ap-northeast-1"
SESSION = "ipad-game-release-inventory"



def failure(stage, result):
    if result.returncode == 252:
        return f"HOLD_{stage}_CLI_ARGUMENT"
    if re.search(r"\((?:AccessDenied|AccessDeniedException|UnauthorizedOperation)\)", result.stderr):
        return f"HOLD_{stage}_DENIED"
    return f"HOLD_{stage}_ERROR"


def inventory(invoke, account, *, session=SESSION):
    if not re.fullmatch(r"[0-9]{12}", account):
        return "HOLD"
    stage = "IDENTITY"
    try:
        caller = invoke("sts", "get-caller-identity")
        if caller.returncode:
            return failure(stage, caller)
        identity = json.loads(caller.stdout)
        if (identity["Account"] != account or
                identity["Arn"] != f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/{session}"):
            return "HOLD"
        stage = "STACK_LIST"
        # The CLI automatically paginates this request. Narrow the captured
        # output to the fixed name; do not return or log the account inventory.
        filt = (
            f"StackSummaries[?StackName=='{STACK}' && StackStatus!='DELETE_COMPLETE']"
            ".[StackId, StackStatus]"
        )
        found = invoke("cloudformation", "list-stacks", "--query", filt)
        if found.returncode:
            return failure(stage, found)
        rows = json.loads(found.stdout)
        if not isinstance(rows, list):
            return "HOLD_STACK_LIST_RESPONSE"
        if not rows:
            return "STACK_ABSENT"
        if len(rows) != 1 or not isinstance(rows[0], list) or len(rows[0]) != 2:
            return "HOLD_STACK_LIST_RESPONSE"
        stackid, status = rows[0]
        prefix = f"arn:aws:cloudformation:{REGION}:{account}:stack/{STACK}/"
        if (not isinstance(status, str) or not status or status == "DELETE_COMPLETE"
                or not stackid.startswith(prefix) or not re.fullmatch(
                    r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", stackid[len(prefix):])):
            return "HOLD_STACK_LIST_RESPONSE"
        stage = "LIST"
        seen = set()
        token = None
        ready = False
        for _ in range(8):
            args = ("--starting-token", token) if token else ()
            result = invoke("cloudformation", "list-change-sets",
                            "--stack-name", stackid, "--max-items", "100", *args)
            if result.returncode:
                return failure(stage, result)
            page = json.loads(result.stdout)
            if not isinstance(page["Summaries"], list):
                return "HOLD"
            for row in page["Summaries"]:
                if row["StackId"] != stackid:
                    return "HOLD"
                ready |= row["Status"] == "CREATE_COMPLETE" and row["ExecutionStatus"] == "AVAILABLE"
            token = page.get("NextToken")
            if token is None:
                return "CANDIDATE_EXISTS_UNVERIFIED" if ready else "NO_AVAILABLE_CHANGE_SET"
            if not isinstance(token, str) or not token or len(token) > 8192 or token in seen:
                return "HOLD"
            seen.add(token)
    except (KeyError, TypeError, ValueError, IndexError, AttributeError, OSError, subprocess.TimeoutExpired):
        return f"HOLD_{stage}_RESPONSE"
    return "HOLD_LIST_PAGE_LIMIT"


def run():
    def invoke(*args):
        proc = subprocess.run([
            "aws", "--no-cli-pager", "--no-cli-auto-prompt", "--region", REGION,
            "--output", "json", *args],
            capture_output=True, text=True, timeout=12,
            env={**os.environ, "AWS_MAX_ATTEMPTS": "1"})
        return proc

    result = inventory(invoke, os.getenv("EXPECTED_ACCOUNT", ""))
    print(result)
    return int(result.startswith("HOLD"))


if __name__ == "__main__":
    raise SystemExit(run())
