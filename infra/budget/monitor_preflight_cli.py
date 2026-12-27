"""AWS CLI transport for the fixed, read-only budget preflight."""
import json
import os
import re
import shutil
import subprocess
import sys

from monitor_preflight import STACK, TAG
from monitor_preflight_source import BILLING_REGION, read_preflight
from reconcile_candidate import APPROVED, Hold, demand

TOKYO = APPROVED["region"]
BUDGET = APPROVED["budgetName"]
ERROR = re.compile(r"(?:aws: \[ERROR\]: )?An error occurred \(([A-Za-z0-9]+)\) when calling the ([A-Za-z]+) operation: ([^\r\n]*)")
ACCESS_DENIED = {"AccessDenied", "AccessDeniedException", "UnauthorizedException", "UnauthorizedOperation"}


def transport(binary, env, account):
    commands = {
        ("sts", TOKYO, "GetCallerIdentity"): ("get-caller-identity", (), {}),
        ("cloudformation", TOKYO, "DescribeStacks"):
            ("describe-stacks", ("--stack-name", STACK), {"StackName": STACK}),
        ("budgets", BILLING_REGION, "DescribeBudget"):
            ("describe-budget", ("--account-id", account, "--budget-name", BUDGET),
             {"AccountId": account, "BudgetName": BUDGET}),
        ("ce", BILLING_REGION, "ListCostAllocationTags"):
            ("list-cost-allocation-tags", ("--type", "UserDefined", "--tag-keys", TAG), {"TagKeys": [TAG]}),
    }
    stopped = None

    def read(service, region, op, **params):
        nonlocal stopped
        try:
            verb, options, expected = commands[(service, region, op)]
            demand(params == expected, "HOLD_CLI_SCOPE")
            cmd = [binary, service, verb, "--region", region, "--output", "json",
                   "--cli-error-format", "legacy", "--no-cli-pager", "--no-cli-auto-prompt", "--no-paginate",
                   "--cli-connect-timeout", "5", "--cli-read-timeout", "8", *options]
            result = subprocess.run(cmd, env=env, stdin=subprocess.DEVNULL, capture_output=True,
                                    timeout=15, text=True, encoding="utf-8")
            if result.returncode == 0:
                value = json.loads(result.stdout)
                demand(type(value) is dict and "ResponseMetadata" not in value, "HOLD_CLI_RESPONSE")
                demand(not value.get("NextToken"), "HOLD_CLI_INCOMPLETE")
                if op == "GetCallerIdentity":
                    demand(re.fullmatch(r"arn:aws:sts::" + account + r":assumed-role/[^/]+/[^/]+",
                                        str(value.get("Arn", ""))), "HOLD_CLI_SESSION")
                return {**value, "ResponseMetadata": {"HTTPStatusCode": 200}}
            error = ERROR.fullmatch(result.stderr.strip())
            demand(result.returncode == 254 and error and error[2] == op and not result.stdout.strip(),
                   "HOLD_CLI_FAILURE")
            code, message = error[1], error[3]
            demand(code not in ACCESS_DENIED, "HOLD_CLI_DENIED")
            if op == "DescribeStacks" and code == "ValidationError" and message == f"Stack with id {STACK} does not exist":
                return {"ResponseMetadata": {"HTTPStatusCode": 400}, "Error": {"Code": code, "Message": message}}
            if op == "DescribeBudget" and code == "NotFoundException":
                return {"ResponseMetadata": {"HTTPStatusCode": 400}, "Error": {"Code": code}}
            raise Hold("HOLD_CLI_FAILURE")
        except subprocess.TimeoutExpired:
            stopped = "HOLD_CLI_TIMEOUT"
            raise Hold(stopped) from None
        except Hold as exc:
            stopped = str(exc)
            raise
        except (KeyError, OSError, ValueError):
            stopped = "HOLD_CLI_RESPONSE"
            raise Hold(stopped) from None

    return read, lambda: stopped


def main():
    observed = lambda: None
    try:
        account = os.environ.get("BUDGET_PREFLIGHT_ACCOUNT", "")
        demand(len(sys.argv) == 1 and re.fullmatch(r"[0-9]{12}", account), "HOLD_CLI_INPUT")
        fields = ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN")
        env = {name: os.environ.get(name, "") for name in fields}
        demand(env["AWS_ACCESS_KEY_ID"].startswith("ASIA") and all(env.values()), "HOLD_CLI_SESSION")
        binary = shutil.which("aws")
        demand(binary, "HOLD_CLI_UNAVAILABLE")
        env.update(PATH=os.defpath, AWS_CONFIG_FILE=os.devnull, AWS_SHARED_CREDENTIALS_FILE=os.devnull,
                   AWS_EC2_METADATA_DISABLED="true", AWS_MAX_ATTEMPTS="1", LC_ALL="C")
        read, observed = transport(os.path.abspath(binary), env, account)
        print(read_preflight(account, read))
        return 0
    except Hold as exc:
        print(observed() or str(exc))
        return 1


if __name__ == "__main__":
    sys.exit(main())
