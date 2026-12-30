"""Read only the budget preview bootstrap stack and role. Emit fixed outcomes."""
import os
import re
import shutil
import subprocess
import sys

from monitor_role_bootstrap import STACK, TOKYO, canonical, decode, need, resolved_tree
from monitor_preflight_cli import ACCESS_DENIED, AUTH_ENV, ERROR
from monitor_preview_role import ROLE_NAME, ROLE_PATH, role_template

SESSION = "ipad-game-budget-preview-role-check"
CODES = {"AUTHZ", "AUTH_ENV", "USAGE", "TIMEOUT", "UNPARSED", "SERVICE_UNKNOWN"}

class ReadHold(ValueError):
    pass


def cause(error):
    return str(error) if isinstance(error, ReadHold) and str(error) in CODES else "UNPARSED"


def transport(binary, credentials, run=subprocess.run):
    allowed = {
        ("sts", "get-caller-identity"): "GetCallerIdentity",
        ("iam", "get-role"): "GetRole",
        ("iam", "get-role-policy"): "GetRolePolicy",
        ("iam", "list-role-policies"): "ListRolePolicies",
        ("iam", "list-attached-role-policies"): "ListAttachedRolePolicies",
        ("cloudformation", "describe-stacks"): "DescribeStacks",
    }

    def aws(service, action, *args, absent=False):
        op = allowed.get((service, action))
        if not op:
            raise ReadHold("USAGE")
        if service == "iam" and args not in {("--role-name", ROLE_NAME),
                ("--role-name", ROLE_NAME, "--policy-name", "OnlyNotificationPreview")}:
            raise ReadHold("USAGE")
        if service == "cloudformation" and args != ("--stack-name", STACK):
            raise ReadHold("USAGE")
        try:
            r = run([binary, service, action, "--region", TOKYO, "--output", "json",
                     "--cli-error-format", "legacy", "--no-cli-pager", "--no-cli-auto-prompt",
                     "--no-paginate", "--cli-connect-timeout", "5", "--cli-read-timeout", "10", *args],
                    env=credentials, timeout=18, stdin=subprocess.DEVNULL, capture_output=True)
        except subprocess.TimeoutExpired:
            raise ReadHold("TIMEOUT") from None
        if r.returncode == 0:
            if r.stderr.strip():
                raise ReadHold("UNPARSED")
            value = decode(r.stdout)
            need(type(value) is dict and "NextToken" not in value and value.get("IsTruncated", False) is False)
            return value
        if r.returncode in (2, 252):
            raise ReadHold("USAGE")
        if r.returncode == 253:
            raise ReadHold("AUTH_ENV")
        if r.returncode == 254 and not r.stdout.strip():
            match = ERROR.fullmatch(r.stderr.decode("utf-8").strip())
            if match and match[2] == op:
                code, detail = match[1], match[3]
                if absent and op == "GetRole" and code == "NoSuchEntity":
                    return None
                if absent and op == "DescribeStacks" and code == "ValidationError" and detail == f"Stack with id {STACK} does not exist":
                    return None
                if code in ACCESS_DENIED:
                    raise ReadHold("AUTHZ")
                if code in AUTH_ENV:
                    raise ReadHold("AUTH_ENV")
                raise ReadHold("SERVICE_UNKNOWN")
        raise ReadHold("UNPARSED")

    return aws


def check(account, aws):
    identity = aws("sts", "get-caller-identity")
    need(identity.get("Account") == account
         and identity.get("Arn") == f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/{SESSION}")
    return snapshot(account, aws, identity)


def snapshot(account, aws, identity):
    """Read both exact targets without binding to a GitHub principal."""
    state, readiness = "STACK_ABSENT", "ROLE_ABSENT"
    role_result, stack_result = None, None
    try:
        role_result = aws("iam", "get-role", "--role-name", ROLE_NAME, absent=True)
    except Exception as exc:
        readiness = "ROLE_" + cause(exc)
    try:
        stack_result = aws("cloudformation", "describe-stacks", "--stack-name", STACK, absent=True)
    except Exception as exc:
        state = "STACK_" + cause(exc)
    if stack_result is not None:
        stack, = stack_result["Stacks"]
        prefix = f"arn:aws:cloudformation:{TOKYO}:{account}:stack/{STACK}/"
        need(stack["StackName"] == STACK and stack["StackId"].startswith(prefix))
        raw_status = stack["StackStatus"]
        state = {"REVIEW_IN_PROGRESS": "STACK_PREVIEW", "CREATE_COMPLETE": "STACK_READY",
                 "CREATE_IN_PROGRESS": "STACK_IN_PROGRESS", "CREATE_FAILED": "STACK_FAILED",
                 "ROLLBACK_IN_PROGRESS": "STACK_IN_PROGRESS",
                 "ROLLBACK_COMPLETE": "STACK_FAILED", "ROLLBACK_FAILED": "STACK_FAILED"}.get(raw_status, "STACK_OTHER")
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
        result = check(account, transport(os.path.abspath(binary), env))
        print(result)
        return 1 if result.startswith("HOLD_") else 0
    except Exception:
        print("HOLD_BUDGET_PREVIEW_ROLE_DIAG_INPUT_OR_IDENTITY")
        return 1


if __name__ == "__main__":
    sys.exit(main())
