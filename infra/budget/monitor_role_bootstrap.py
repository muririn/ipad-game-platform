"""One-shot bootstrap for the budget-preview role. Requires scoped AWS credentials."""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from monitor_change_set import decode
from monitor_preflight_cli import ERROR, TOKYO
from monitor_preview_role import ROLE_NAME, ROLE_PATH, role_template

STACK = "ipad-game-budget-preview-identity"
LOGICAL = "BudgetPreviewRole"
SESSION = "ipad-game-budget-preview-bootstrap"
PASS = "BUDGET_PREVIEW_ROLE_READBACK_OK"
HOLD = "HOLD_BUDGET_PREVIEW_ROLE_BOOTSTRAP"
UUID = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"


def need(ok):
    if not ok:
        raise ValueError(HOLD)


def canonical(value):
    return json.dumps(value, sort_keys=True)


def resolved_tree(value, account):
    if isinstance(value, dict) and set(value) == {"Fn::Sub"}:
        return value["Fn::Sub"].replace("${AWS::AccountId}", account).replace("${AWS::Partition}", "aws")
    if isinstance(value, dict):
        return {k: resolved_tree(v, account) for k, v in value.items()}
    if isinstance(value, list):
        return [resolved_tree(v, account) for v in value]
    return value


def polling(invoke, stop, allowed, attempts, wait):
    for index in range(attempts):
        state, packet = invoke()
        if state == stop:
            return packet
        need(state in allowed)
        if index + 1 < attempts:
            wait(4)
    raise ValueError(HOLD)


def bootstrap(account, run, aws, wait=time.sleep):
    need(re.fullmatch(r"[0-9]{12}", account))
    need(re.fullmatch(r"[1-9][0-9]{0,19}", run))
    identity = aws("sts", "get-caller-identity")
    expected_arn = f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/{SESSION}"
    need(identity.get("Account") == account and identity.get("Arn") == expected_arn)
    need(aws("iam", "get-role", "--role-name", ROLE_NAME, absent=True) is None)
    need(aws("cloudformation", "describe-stacks", "--stack-name", STACK, absent=True) is None)
    name = f"budget-preview-identity-{run}-1"
    template = role_template()
    with tempfile.TemporaryDirectory(prefix="budget-preview-role-") as target:
        file = Path(target) / "input.json"
        file.write_text(json.dumps({
            "StackName": STACK, "ChangeSetName": name, "ClientToken": name,
            "ChangeSetType": "CREATE", "Capabilities": ["CAPABILITY_NAMED_IAM"],
            "OnStackFailure": "DO_NOTHING", "IncludeNestedStacks": False,
            "TemplateBody": json.dumps(template),
        }), encoding="utf-8")
        made = aws("cloudformation", "create-change-set", "--cli-input-json", "file://" + str(file))
    cs, sid = made["Id"], made["StackId"]
    prefix = f"arn:aws:cloudformation:{TOKYO}:{account}:"
    need(re.fullmatch(re.escape(prefix + "changeSet/" + name + "/") + UUID, cs))
    need(re.fullmatch(re.escape(prefix + "stack/" + STACK + "/") + UUID, sid))

    def view():
        record = aws("cloudformation", "describe-change-set", "--change-set-name", cs)
        need(record.get("ChangeSetId") == cs and record.get("StackId") == sid and record.get("StackName") == STACK)
        return record.get("Status"), record

    preview = polling(view, "CREATE_COMPLETE", {"CREATE_PENDING", "CREATE_IN_PROGRESS"}, 16, wait)
    need(preview.get("ExecutionStatus") == "AVAILABLE" and preview.get("ChangeSetName") == name)
    need(preview.get("IncludeNestedStacks", False) is False and not preview.get("ImportExistingResources", False))
    need(preview.get("Capabilities") == ["CAPABILITY_NAMED_IAM"])
    change, = preview["Changes"]
    resource = change["ResourceChange"]
    need(change.get("Type") == "Resource" and not change.get("HookInvocationCount", 0)
         and resource.get("LogicalResourceId") == LOGICAL and resource.get("ResourceType") == "AWS::IAM::Role"
         and resource.get("Action") == "Add" and resource.get("Replacement") in (None, "False")
         and not resource.get("PhysicalResourceId") and not resource.get("ChangeSetId"))
    actual = aws("cloudformation", "get-template", "--change-set-name", cs, "--template-stage", "Original")
    need(canonical(decode(actual["TemplateBody"])) == canonical(template))
    record, = aws("cloudformation", "describe-stacks", "--stack-name", sid)["Stacks"]
    need(record.get("StackId") == sid and record.get("StackStatus") == "REVIEW_IN_PROGRESS")
    need(aws("iam", "get-role", "--role-name", ROLE_NAME, absent=True) is None)
    need(aws("sts", "get-caller-identity") == identity)
    need(view()[1] == preview)
    aws("cloudformation", "execute-change-set", "--change-set-name", cs,
        "--client-request-token", name + "-execute", empty=True)

    def stack_view():
        info, = aws("cloudformation", "describe-stacks", "--stack-name", sid)["Stacks"]
        need(info.get("StackId") == sid and info.get("StackName") == STACK)
        return info.get("StackStatus"), info

    polling(stack_view, "CREATE_COMPLETE", {"CREATE_IN_PROGRESS", "REVIEW_IN_PROGRESS"}, 30, wait)
    props = resolved_tree(template["Resources"][LOGICAL]["Properties"], account)
    role = aws("iam", "get-role", "--role-name", ROLE_NAME)["Role"]
    need(role.get("Arn") == f"arn:aws:iam::{account}:role{ROLE_PATH}{ROLE_NAME}"
         and role.get("Path") == ROLE_PATH and role.get("RoleName") == ROLE_NAME
         and role.get("MaxSessionDuration") == props["MaxSessionDuration"]
         and canonical(role.get("AssumeRolePolicyDocument")) == canonical(props["AssumeRolePolicyDocument"]))
    inline, = props["Policies"]
    opts = ("--role-name", ROLE_NAME)
    need(aws("iam", "list-role-policies", *opts)["PolicyNames"] == [inline["PolicyName"]])
    need(aws("iam", "list-attached-role-policies", *opts)["AttachedPolicies"] == [])
    readback = aws("iam", "get-role-policy", *opts, "--policy-name", inline["PolicyName"])
    need(canonical(readback["PolicyDocument"]) == canonical(inline["PolicyDocument"]))
    return PASS


def cli(binary, credentials):
    def aws(service, action, *args, absent=False, empty=False):
        r = subprocess.run(
            [binary, service, action, "--region", TOKYO, "--output", "json", "--cli-error-format", "legacy",
             "--no-cli-pager", "--no-cli-auto-prompt", "--no-paginate",
             "--cli-connect-timeout", "5", "--cli-read-timeout", "10", *args],
            env=credentials, timeout=18, stdin=subprocess.DEVNULL, capture_output=True,
        )
        if absent and r.returncode == 254 and not r.stdout.strip():
            match = ERROR.fullmatch(r.stderr.decode("utf-8").strip())
            if match and action == "get-role" and match.group(1, 2) == ("NoSuchEntity", "GetRole"):
                return None
            if match and action == "describe-stacks" and match.group(1, 2) == ("ValidationError", "DescribeStacks") and match[3] == f"Stack with id {STACK} does not exist":
                return None
        need(r.returncode == 0 and not r.stderr.strip())
        if empty:
            need(not r.stdout.strip() or decode(r.stdout) == {})
            return None
        doc = decode(r.stdout)
        need(type(doc) is dict and "NextToken" not in doc and doc.get("IsTruncated", False) is False)
        return doc

    return aws


def main():
    try:
        need(len(sys.argv) == 1 and os.environ.get("GITHUB_RUN_ATTEMPT") == "1")
        binary = shutil.which("aws")
        need(binary)
        env = {k: os.environ[k] for k in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN")}
        need(env["AWS_ACCESS_KEY_ID"].startswith("ASIA"))
        env.update(PATH=os.defpath, AWS_CONFIG_FILE=os.devnull, AWS_SHARED_CREDENTIALS_FILE=os.devnull,
                   AWS_EC2_METADATA_DISABLED="true", AWS_MAX_ATTEMPTS="1", LC_ALL="C")
        print(bootstrap(os.environ.get("BUDGET_BOOTSTRAP_ACCOUNT", ""), os.environ.get("GITHUB_RUN_ID", ""),
                        cli(os.path.abspath(binary), env)))
        return 0
    except Exception:
        # The operation is not repeated automatically, even for indeterminate writes.
        print(HOLD)
        return 1


if __name__ == "__main__":
    sys.exit(main())
