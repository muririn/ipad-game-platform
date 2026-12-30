"""Read only the budget preview bootstrap stack and role. Emit fixed outcomes."""
import os
import re
import shutil
import sys

from monitor_role_bootstrap import STACK, TOKYO, canonical, cli, need, resolved_tree
from monitor_preview_role import ROLE_NAME, ROLE_PATH, role_template

SESSION = "ipad-game-budget-preview-role-check"
ROLE_REJECTED = "HOLD_BUDGET_PREVIEW_ROLE_DIAG_ROLE"
STACK_REJECTED = "HOLD_BUDGET_PREVIEW_ROLE_DIAG_STACK"


def check(account, aws):
    identity = aws("sts", "get-caller-identity")
    need(identity.get("Account") == account
         and identity.get("Arn") == f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/{SESSION}")
    try:
        role_result = aws("iam", "get-role", "--role-name", ROLE_NAME, absent=True)
    except Exception:
        return ROLE_REJECTED
    try:
        stack_result = aws("cloudformation", "describe-stacks", "--stack-name", STACK, absent=True)
    except Exception:
        return STACK_REJECTED
    state = "STACK_ABSENT"
    if stack_result is not None:
        stack, = stack_result["Stacks"]
        prefix = f"arn:aws:cloudformation:{TOKYO}:{account}:stack/{STACK}/"
        need(stack["StackName"] == STACK and stack["StackId"].startswith(prefix))
        raw_status = stack["StackStatus"]
        state = {"REVIEW_IN_PROGRESS": "STACK_PREVIEW", "CREATE_COMPLETE": "STACK_READY",
                 "CREATE_IN_PROGRESS": "STACK_IN_PROGRESS", "CREATE_FAILED": "STACK_FAILED",
                 "ROLLBACK_IN_PROGRESS": "STACK_IN_PROGRESS",
                 "ROLLBACK_COMPLETE": "STACK_FAILED", "ROLLBACK_FAILED": "STACK_FAILED"}.get(raw_status, "STACK_OTHER")
    readiness = "ROLE_ABSENT"
    if role_result is not None:
        try:
            role = role_result["Role"]
            props = resolved_tree(role_template()["Resources"]["BudgetPreviewRole"]["Properties"], account)
            need(role.get("Arn") == f"arn:aws:iam::{account}:role{ROLE_PATH}{ROLE_NAME}"
                 and role.get("Path") == ROLE_PATH and role.get("RoleName") == ROLE_NAME)
            opts = ("--role-name", ROLE_NAME)
            expected, = props["Policies"]
            names = aws("iam", "list-role-policies", *opts)["PolicyNames"]
            attached = aws("iam", "list-attached-role-policies", *opts)["AttachedPolicies"]
            full = None
            if names == [expected["PolicyName"]]:
                full = aws("iam", "get-role-policy", *opts, "--policy-name", expected["PolicyName"])["PolicyDocument"]
            readiness = "ROLE_MATCH" if (role.get("MaxSessionDuration") == props["MaxSessionDuration"]
               and canonical(role.get("AssumeRolePolicyDocument")) == canonical(props["AssumeRolePolicyDocument"])
               and attached == [] and canonical(full) == canonical(expected["PolicyDocument"])) else "ROLE_MISMATCH"
        except Exception:
            readiness = "ROLE_PRESENT_UNVERIFIED"
    need(aws("sts", "get-caller-identity") == identity)
    return "BUDGET_PREVIEW_ROLE_DIAG_" + state + "_" + readiness


def main():
    try:
        account = os.environ.get("BUDGET_ROLE_DIAG_ACCOUNT", "")
        need(len(sys.argv) == 1 and re.fullmatch(r"[0-9]{12}", account))
        binary = shutil.which("aws")
        need(binary)
        env = {k: os.environ[k] for k in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN")}
        need(env["AWS_ACCESS_KEY_ID"].startswith("ASIA") and all(env.values()))
        env.update(PATH=os.defpath, AWS_CONFIG_FILE=os.devnull, AWS_SHARED_CREDENTIALS_FILE=os.devnull,
                   AWS_EC2_METADATA_DISABLED="true", AWS_MAX_ATTEMPTS="1", LC_ALL="C")
        result = check(account, cli(os.path.abspath(binary), env))
        print(result)
        return 1 if result.startswith("HOLD_") else 0
    except Exception:
        print("HOLD_BUDGET_PREVIEW_ROLE_DIAG_INPUT_OR_IDENTITY")
        return 1


if __name__ == "__main__":
    sys.exit(main())
