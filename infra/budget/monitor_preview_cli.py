"""One create-only CloudFormation preview with fixed preflight and no execute path."""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from monitor_change_set import MATCH, check_preview, decode
from monitor_input import FORMAT_OK, classify
from monitor_only import BASELINE, project_monitor_only
from monitor_preflight import MATCH as PREFLIGHT_OK
from monitor_preflight_cli import STACK, TOKYO, transport
from monitor_preflight_source import read_preflight

HOLD = "HOLD_BUDGET_PREVIEW"
ROLE = "ipad-game-budget-preview"
SESSION = "ipad-game-budget-notification-preview"


def need(value):
    if not value:
        raise ValueError(HOLD)


def preview(account, email, run_id, aws, sleep=time.sleep):
    need(re.fullmatch(r"[0-9]{12}", account))
    need(re.fullmatch(r"[1-9][0-9]{0,19}", run_id))
    need(classify(email) == FORMAT_OK)
    arn = f"arn:aws:sts::{account}:assumed-role/{ROLE}/{SESSION}"
    expected = aws("get-caller-identity")
    need(expected.get("Account") == account and expected.get("Arn") == arn)
    need(aws("preflight") == PREFLIGHT_OK)
    name = f"budget-monitor-{run_id}-1"
    template = project_monitor_only(decode(BASELINE.read_bytes()))
    parameters = [
        {"ParameterKey": "AlertEmail", "ParameterValue": email},
        {"ParameterKey": "ProjectCostAllocationTagActive", "ParameterValue": "true"},
    ]
    with tempfile.TemporaryDirectory(prefix="budget-preview-") as d:
        path = Path(d) / "input.json"
        payload = {"StackName": STACK, "ChangeSetName": name, "ChangeSetType": "CREATE",
                   "ClientToken": name, "IncludeNestedStacks": False,
                   "TemplateBody": json.dumps(template), "Parameters": parameters}
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(payload, f)
        created = aws("create-change-set", "--cli-input-json", "file://" + str(path))
    change_set, stack_id = created["Id"], created["StackId"]
    prefix = f"arn:aws:cloudformation:{TOKYO}:{account}:"
    uid = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
    need(re.fullmatch(re.escape(prefix + "changeSet/" + name + "/") + uid, change_set))
    need(re.fullmatch(re.escape(prefix + "stack/" + STACK + "/") + uid, stack_id))
    for i in range(12):
        described = aws("describe-change-set", "--change-set-name", change_set)
        need(described.get("ChangeSetId") == change_set and described.get("StackId") == stack_id)
        state = described.get("Status")
        if state == "CREATE_COMPLETE":
            break
        need(state in {"CREATE_PENDING", "CREATE_IN_PROGRESS"})
        if i < 11:
            sleep(3)
    else:
        raise ValueError(HOLD)
    observed = aws("get-template", "--change-set-name", change_set, "--template-stage", "Original")
    stack = aws("describe-stacks", "--stack-name", stack_id)
    need(aws("get-caller-identity") == expected)
    return check_preview(described, observed, stack, account, change_set)


def invoke(binary, env, account):
    read, _ = transport(binary, env, account)
    verbs = {
        "get-caller-identity": "sts", "create-change-set": "cloudformation",
        "describe-change-set": "cloudformation", "get-template": "cloudformation",
        "describe-stacks": "cloudformation",
    }

    def aws(verb, *args):
        if verb == "preflight":
            return read_preflight(account, read)
        result = subprocess.run(
            [binary, verbs[verb], verb, "--region", TOKYO, "--output", "json",
             "--no-cli-auto-prompt", "--no-cli-pager", "--no-paginate",
             "--cli-connect-timeout", "5", "--cli-read-timeout", "8", *args],
            env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=15,
        )
        need(result.returncode == 0 and not result.stderr.strip())
        parsed = decode(result.stdout)
        need(type(parsed) is dict and "NextToken" not in parsed)
        return parsed

    return aws


def main():
    try:
        need(len(sys.argv) == 1 and os.environ.get("GITHUB_RUN_ATTEMPT") == "1")
        account = os.environ.get("BUDGET_PREVIEW_ACCOUNT", "")
        binary = shutil.which("aws")
        need(binary)
        env = {k: os.environ[k] for k in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN")}
        need(env["AWS_ACCESS_KEY_ID"].startswith("ASIA") and all(env.values()))
        env.update(PATH=os.defpath, AWS_CONFIG_FILE=os.devnull, AWS_SHARED_CREDENTIALS_FILE=os.devnull,
                   AWS_EC2_METADATA_DISABLED="true", AWS_MAX_ATTEMPTS="1", LC_ALL="C")
        result = preview(account, os.environ.get("BUDGET_ALERT_EMAIL"), os.environ.get("GITHUB_RUN_ID", ""),
                         invoke(os.path.abspath(binary), env, account))
        need(result == MATCH)
        print(result)
        return 0
    except (ValueError, KeyError, AttributeError, TypeError, OSError, RecursionError, subprocess.SubprocessError):
        print(HOLD)
        return 1
    except Exception:
        # No exception text: CLI errors and memory may contain protected inputs.
        print(HOLD)
        return 1


if __name__ == "__main__":
    sys.exit(main())
