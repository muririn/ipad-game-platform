"""Classify existing recording paths without billable Cost Explorer queries."""
import json
import os
import re
import subprocess
import sys

import account_preflight as guard

REGIONS = (("TOKYO", "ap-northeast-1"), ("GLOBAL_CONTROL", "us-east-1"))
SESSION = "ipad-game-held-storage-cost-read"
OPERATIONS = {
    "sts": {"get-caller-identity"},
    "configservice": {"list-configuration-recorders"},
    "cloudtrail": {"describe-trails", "list-event-data-stores"},
}


def invoke(region, service, operation, *args):
    if region not in {r for _, r in REGIONS} or operation not in OPERATIONS.get(service, set()):
        raise guard.Hold("READ_SCOPE")
    p = subprocess.run(["aws", "--region", region, "--no-cli-pager", "--no-cli-auto-prompt",
                        "--output", "json", service, operation, *args], capture_output=True, text=True,
                       timeout=35, check=False, env={**os.environ, "AWS_MAX_ATTEMPTS": "1"})
    if p.returncode or p.stderr.strip() or len(p.stdout.encode("utf-8")) > 524288:
        raise guard.Hold("READ_UNCONFIRMED")
    return json.loads(p.stdout, object_pairs_hook=guard._unique)


def entries(result, field):
    if (not isinstance(result, dict) or result.get("NextToken") or result.get("nextToken")
            or result.get("ContinuationToken") or not isinstance(result.get(field), list)
            or len(result[field]) > 50 or any(not isinstance(row, dict) or not row for row in result[field])):
        raise guard.Hold("READ_INCOMPLETE")
    return result[field]


def check(account, aws=invoke, emit=print):
    if re.fullmatch(r"[0-9]{12}", account) is None:
        raise guard.Hold("ACCOUNT")
    who = aws("ap-northeast-1", "sts", "get-caller-identity")
    if who.get("Account") != account or who.get("Arn") != (
            f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/{SESSION}"):
        raise guard.Hold("IDENTITY_SCOPE")
    complete, possible = True, False
    for label, region in REGIONS:
        specs = (
            ("PAID_CONFIG", "configservice", "list-configuration-recorders", "ConfigurationRecorderSummaries",
             ("--filters", "filterName=recordingScope,filterValue=PAID", "--max-items", "50")),
            ("TRAIL", "cloudtrail", "describe-trails", "trailList", ("--include-shadow-trails",)),
            ("EVENT_DATA_STORE", "cloudtrail", "list-event-data-stores", "EventDataStores", ("--max-results", "50")),
        )
        for key, service, operation, field, argv in specs:
            try:
                rows = entries(aws(region, service, operation, *argv), field)
                possible |= bool(rows)
                emit(f"{label} {key} " + ("PRESENT_POTENTIAL" if rows else "NO_ENTRY_RETURNED"))
                if key == "TRAIL":
                    forwarding = any(x.get("CloudWatchLogsLogGroupArn") for x in rows)
                    emit(f"{label} EXISTING_LOG_DESTINATION " + ("PRESENT_POTENTIAL" if forwarding else "NO_ENTRY_RETURNED"))
            except (guard.Hold, ValueError, TypeError, KeyError, AttributeError, OSError, subprocess.SubprocessError):
                complete = False
                emit(f"{label} {key} UNKNOWN")
    if not complete:
        return "HOLD_RECORDING_SCOPE_INCOMPLETE"
    if possible:
        return "RECORDING_PATHS_PRESENT_COST_REVIEW_REQUIRED"
    return "NO_RECORDING_PATHS_RETURNED_IN_SCOPE_COST_NOT_ATTESTED"


def main():
    try:
        result = check(os.environ["EXPECTED_ACCOUNT"])
    except (guard.Hold, ValueError, TypeError, KeyError, AttributeError, OSError, subprocess.SubprocessError):
        result = "HOLD_COST_METADATA_UNCONFIRMED"
    print(result)
    return int(result.startswith("HOLD_"))


if __name__ == "__main__":
    sys.exit(main())
