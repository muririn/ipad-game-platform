"""Check the stopped first-ZIP prerequisites from an existing operator session.

This command does not open a window, produce an authorization receipt, or upload.
"""

import argparse
from pathlib import Path
import re
import sys

from held_runtime_window import observe_latch, observe_runtime_bucket, protected_cli_reader, render_live_policy
from prepare_held_runtime_source import check

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "infra/bootstrap/release-isolation"))
from make import template


def check_stopped(read, account, expected_caller, digest):
    check(re.fullmatch(r"[0-9]{12}", account) is not None
          and re.fullmatch(r"arn:aws:sts::" + account + r":assumed-role/[A-Za-z0-9_+=,.@-]+/[A-Za-z0-9_+=,.@-]+",
                           expected_caller) is not None)
    role = expected_caller.split("/")[1]
    # Do not treat the writer (or a GitHub static publisher) as the observer.
    check(role not in {"ipad-game-runtime-ingest", "ipad-game-static-publisher"})

    def verify_identity():
        identity = read("GetCallerIdentity", {})
        check(identity["Account"] == account and identity["Arn"] == expected_caller)

    verify_identity()
    before = observe_latch(read, account)
    check(before["observedPolicy"]["document"] == render_live_policy(template(), account))
    observe_runtime_bucket(read, account, digest)
    after = observe_latch(read, account)
    check(after == before)
    verify_identity()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", required=True)
    parser.add_argument("--account", required=True)
    parser.add_argument("--expected-caller", required=True)
    parser.add_argument("--digest", required=True)
    args = parser.parse_args()
    try:
        check(re.fullmatch(r"[0-9a-f]{64}", args.digest) is not None)
        check_stopped(protected_cli_reader(args.profile), args.account, args.expected_caller, args.digest)
    except (OSError, ValueError, TypeError, KeyError):
        sys.exit("HOLD_STOPPED_RUNTIME_READ_ONLY")
    print("MATCH_STOPPED_RUNTIME_READ_ONLY_NO_WRITE")


if __name__ == "__main__":
    main()
