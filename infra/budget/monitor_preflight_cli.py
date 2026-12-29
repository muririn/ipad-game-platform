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
# CLI 2.42.5 emits this exact suffix with AWS_MAX_ATTEMPTS=1.
ERROR = re.compile(r"(?:aws: \[ERROR\]: )?An error occurred \(([A-Za-z0-9]+)\) when calling the ([A-Za-z]+) operation(?: \(reached max retries: 0\))?: ([^\r\n]*)")
ACCESS_DENIED = {
    "AccessDenied", "AccessDeniedException", "AuthorizationDenied", "AuthorizationError",
    "UnauthorizedException", "UnauthorizedOperation", "NotAuthorizedException",
}
AUTH_ENV = {"ExpiredToken", "ExpiredTokenException", "InvalidClientTokenId",
            "InvalidIdentityToken", "InvalidSecurityToken", "UnrecognizedClientException",
            "SignatureDoesNotMatch"}
PHASES = {"INPUT", "STS_FIRST", "STACK", "BUDGET", "TAG", "STS_LAST"}
REASONS = {"SCOPE", "UNPARSED", "INCOMPLETE", "IDENTITY", "USAGE", "AUTH_ENV",
           "AUTHZ", "SERVICE_UNKNOWN", "TIMEOUT", "UNAVAILABLE", "IDENTITY_CHANGED",
           "NOT_PROVEN_ABSENT", "NOT_PROVEN_ACTIVE", "UNKNOWN"}
PHASE_BY_OPERATION = {"DescribeStacks": "STACK", "DescribeBudget": "BUDGET",
                      "ListCostAllocationTags": "TAG"}
SEMANTIC_HOLD = {
    "HOLD_IDENTITY": (None, "IDENTITY"),
    "HOLD_IDENTITY_CHANGED": ("STS_LAST", "IDENTITY_CHANGED"),
    "HOLD_STACK_SCOPE": ("STACK", "SCOPE"),
    "HOLD_STACK_NOT_PROVEN_ABSENT": ("STACK", "NOT_PROVEN_ABSENT"),
    "HOLD_BUDGET_SCOPE": ("BUDGET", "SCOPE"),
    "HOLD_BUDGET_NOT_PROVEN_ABSENT": ("BUDGET", "NOT_PROVEN_ABSENT"),
    "HOLD_TAG_SCOPE": ("TAG", "SCOPE"),
    "HOLD_TAG_NOT_PROVEN_ACTIVE": ("TAG", "NOT_PROVEN_ACTIVE"),
    "HOLD_CLI_INPUT": ("INPUT", "USAGE"),
    "HOLD_CLI_SESSION": ("INPUT", "AUTH_ENV"),
    "HOLD_CLI_UNAVAILABLE": ("INPUT", "UNAVAILABLE"),
}


def transport(binary, env, account, run=subprocess.run):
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
    phase, reason, sts_count = "INPUT", None, 0

    def read(service, region, op, **params):
        nonlocal phase, reason, sts_count
        phase = PHASE_BY_OPERATION.get(op, "INPUT")
        if op == "GetCallerIdentity":
            phase = "STS_FIRST" if sts_count == 0 else "STS_LAST"
            sts_count += 1
        try:
            demand((service, region, op) in commands, "SCOPE")
            verb, options, expected = commands[(service, region, op)]
            demand(params == expected, "SCOPE")
            cmd = [binary, service, verb, "--region", region, "--output", "json",
                   "--cli-error-format", "legacy", "--no-cli-pager", "--no-cli-auto-prompt", "--no-paginate",
                   "--cli-connect-timeout", "5", "--cli-read-timeout", "8", *options]
            result = run(cmd, env=env, stdin=subprocess.DEVNULL, capture_output=True,
                         timeout=15, text=True, encoding="utf-8")
            if result.returncode == 0:
                value = json.loads(result.stdout)
                demand(type(value) is dict and "ResponseMetadata" not in value, "UNPARSED")
                demand(value.get("NextToken") is None, "INCOMPLETE")
                if op == "GetCallerIdentity":
                    demand(re.fullmatch(r"arn:aws:sts::" + account + r":assumed-role/[^/]+/[^/]+",
                                        str(value.get("Arn", ""))), "IDENTITY")
                return {**value, "ResponseMetadata": {"HTTPStatusCode": 200}}
            if result.returncode in (2, 252):
                raise Hold("USAGE")
            if result.returncode == 253:
                raise Hold("AUTH_ENV")
            error = ERROR.fullmatch(result.stderr.strip())
            demand(result.returncode == 254 and error and error[2] == op and not result.stdout.strip(),
                   "UNPARSED")
            code, message = error[1], error[3]
            demand(code not in ACCESS_DENIED, "AUTHZ")
            demand(code not in AUTH_ENV, "AUTH_ENV")
            if op == "DescribeStacks" and code == "ValidationError" and message == f"Stack with id {STACK} does not exist":
                return {"ResponseMetadata": {"HTTPStatusCode": 400}, "Error": {"Code": code, "Message": message}}
            if op == "DescribeBudget" and code == "NotFoundException":
                return {"ResponseMetadata": {"HTTPStatusCode": 400}, "Error": {"Code": code}}
            raise Hold("SERVICE_UNKNOWN")
        except subprocess.TimeoutExpired:
            reason = "TIMEOUT"
            raise Hold(reason) from None
        except Hold as exc:
            reason = str(exc)
            raise
        except ValueError:
            reason = "UNPARSED"
            raise Hold(reason) from None
        except OSError:
            reason = "UNAVAILABLE"
            raise Hold(reason) from None

    return read, lambda: (phase, reason)


def public_hold(observed, error):
    phase, reason = observed()
    if reason is None:
        fixed_phase, reason = SEMANTIC_HOLD.get(str(error), (None, "UNKNOWN"))
        phase = fixed_phase or phase
    safe_phase = phase if phase in PHASES else "INPUT"
    safe_reason = reason if reason in REASONS else "UNKNOWN"
    return f"HOLD_PREFLIGHT_{safe_phase}_{safe_reason}"


def main():
    observed = lambda: ("INPUT", None)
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
        print(public_hold(observed, exc))
        return 1


if __name__ == "__main__":
    sys.exit(main())
