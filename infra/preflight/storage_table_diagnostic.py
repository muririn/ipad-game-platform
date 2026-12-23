"""Emit only fixed diagnostic categories while comparing DescribeTable calls."""
import json
import os
import re
import subprocess


ENV = {**os.environ, "AWS_MAX_ATTEMPTS": "1"}
OPTIONS = ["--region", "ap-northeast-1", "--no-cli-pager", "--no-cli-auto-prompt"]
TABLE = "ipad-game-data"
def unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate field")
        result[key] = value
    return result


def execute(*args):
    return subprocess.run(["aws", *args], check=False, capture_output=True, text=True, timeout=35, env=ENV)


def structured_code(result):
    if result.returncode != 254 or len(result.stderr) > 16384:
        return None
    try:
        error = json.loads(result.stderr, object_pairs_hook=unique_pairs)
    except (ValueError, RecursionError):
        return None
    if not isinstance(error, dict) or not isinstance(error.get("Message"), str):
        return None
    return error.get("Code")


def category(result):
    if result.returncode == 0:
        return "PRESENT" if result.stdout.strip() and not result.stderr.strip() else "UNCONFIRMED"
    if result.stdout.strip():
        return "UNCONFIRMED"
    code = structured_code(result)
    if code == "ResourceNotFoundException":
        return "ABSENCE_DIAGNOSTIC"
    if code in ("AccessDenied", "AccessDeniedException", "UnauthorizedOperation"):
        return "DENIED"
    return "OTHER_SERVICE_ERROR" if isinstance(code, str) and re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,95}", code) else "UNCONFIRMED"



def bucket_category(result):
    if result.returncode == 0:
        return "PRESENT" if not result.stderr.strip() else "UNCONFIRMED"
    if result.stdout.strip():
        return "UNCONFIRMED"
    code = structured_code(result)
    if code == "404":
        return "HEAD_NOT_FOUND"
    if code == "403":
        return "DENIED"
    if code == "400":
        return "BAD_REQUEST"
    return "UNCONFIRMED"


def main():
    account = os.environ.get("EXPECTED_ACCOUNT", "")
    if not re.fullmatch(r"[0-9]{12}", account):
        return 2
    actual = execute(*OPTIONS, "sts", "get-caller-identity", "--query", "Arn", "--output", "text")
    expected = f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/ipad-game-storage-preview"
    if actual.returncode or actual.stderr.strip() or actual.stdout.strip() != expected:
        print("HOLD IDENTITY_NOT_CONFIRMED")
        return 2
    version = execute("--version")
    match = re.search(r"^aws-cli/([0-9]+\.[0-9]+\.[0-9]+)\b", (version.stdout or version.stderr).strip())
    print("AWS_CLI_VERSION", match[1] if match else "UNCONFIRMED")
    calls = {
        "PREVIEW": [*OPTIONS, "--output", "json", "dynamodb", "describe-table", "--no-paginate",
                    "--cli-input-json", json.dumps({"TableName": TABLE})],
        "INVENTORY": [*OPTIONS, "dynamodb", "describe-table", "--table-name", TABLE,
                      "--query", "Table.TableStatus", "--output", "text"],
    }
    for label, argv in calls.items():
        result = execute(*argv, "--cli-error-format", "json")
        print(label, category(result), "EXIT", result.returncode)
    bucket = f"ipad-game-web-{account}-ap-northeast-1"
    result = execute(*OPTIONS, "--output", "json", "s3api", "head-bucket",
                     "--bucket", bucket, "--expected-bucket-owner", account,
                     "--cli-error-format", "json")
    print("BUCKET", bucket_category(result), "EXIT", result.returncode)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, ValueError, subprocess.SubprocessError):
        print("HOLD CLI_DIAGNOSTIC_UNAVAILABLE")
        raise SystemExit(2) from None
