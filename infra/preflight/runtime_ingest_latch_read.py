"""Read one dedicated runtime ingest role. A nonattached latch is not permission."""

import json
import os
import re
import subprocess
import sys

ROLE = "ipad-game-runtime-ingest"
SESSION = "ipad-game-runtime-latch-read"
POLICY = "ipad-game-release-latch-tokyo-v1"
ATTACHED = "RUNTIME_INGEST_STOP_LATCH_ATTACHED"
ABSENT = "RUNTIME_INGEST_STOP_LATCH_NOT_ATTACHED_WRITE_NOT_VERIFIED"


def require(value):
    if not value:
        raise ValueError("Unverified read")


def observe(account, call):
    require(isinstance(account, str) and re.fullmatch(r"[0-9]{12}", account))
    ident = call("sts", "get-caller-identity")
    require(ident.get("Account") == account and ident.get("Arn") ==
            f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/{SESSION}")
    role = call("iam", "get-role", "--role-name", ROLE)["Role"]
    require(role.get("Arn") == f"arn:aws:iam::{account}:role/ipad-game/release/{ROLE}"
            and role.get("RoleName") == ROLE and role.get("Path") == "/ipad-game/release/")
    listing = call("iam", "list-attached-role-policies", "--role-name", ROLE, "--no-paginate")
    require(listing.get("IsTruncated") is False and "Marker" not in listing)
    policies = listing["AttachedPolicies"]
    require(isinstance(policies, list) and len(policies) <= 100 and
            all(isinstance(p, dict) and isinstance(p.get("PolicyArn"), str)
                and isinstance(p.get("PolicyName"), str) and
                p["PolicyArn"].split("/")[-1] == p["PolicyName"] for p in policies))
    arns = {p["PolicyArn"] for p in policies}
    require(len(arns) == len(policies))
    named = {p["PolicyArn"] for p in policies if p["PolicyName"] == POLICY}
    expected = f"arn:aws:iam::{account}:policy/ipad-game/budget/{POLICY}"
    require(not named or named == {expected})
    return ATTACHED if expected in arns else ABSENT


def call_aws(*args):
    result = subprocess.run(("aws", "--region", "ap-northeast-1", "--output", "json",
                             "--no-cli-pager", "--no-cli-auto-prompt", *args),
                            capture_output=True, check=True, timeout=15)
    require(len(result.stdout) <= 128 * 1024)
    return json.loads(result.stdout)


if __name__ == "__main__":
    try:
        print(observe(os.environ["EXPECTED_ACCOUNT"], call_aws))
    except (ValueError, KeyError, AttributeError, TypeError, OSError, subprocess.SubprocessError):
        sys.exit("HOLD: RUNTIME_INGEST_LATCH_READ_UNVERIFIED")
