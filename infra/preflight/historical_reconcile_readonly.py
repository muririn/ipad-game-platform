"""Credentialed entry point for the fixed historical inspection only."""
import os
from pathlib import Path
import re
import subprocess
import sys

import account_preflight as guard
import held_storage_cli as cli
import historical_held_storage_reconcile as contract
import stopped_storage_preview as storage

SESSION = "ipad-held-storage-reconcile-ro"
READ_FAILURES = {
    ("sts", "get-caller-identity"): "IDENTITY",
    ("cloudtrail", "lookup-events"): "CLOUDTRAIL",
    ("cloudformation", "describe-change-set"): "CHANGE_SET",
    ("cloudformation", "get-template"): "ORIGINAL",
    ("cloudformation", "describe-stacks"): "STACK",
    ("cloudformation", "list-stack-resources"): "RESOURCES",
    ("cloudformation", "list-change-sets"): "INVENTORY",
}
SAFE_REASONS = {"ORIGINAL_TEMPLATE_MISMATCH", "APPLY_OTHER_PREVIEWS"} | contract.INVENTORY_HOLDS


def inspect(directory, env, read=cli.aws, get=cli.github, reconcile=contract.reconcile):
    cli.require_owner(env)
    account = env.get("EXPECTED_ACCOUNT", "")
    storage.require(env.get("GITHUB_RUN_ATTEMPT") == "1" and re.fullmatch(r"[0-9]{12}", account)
                    and directory.is_absolute(), "READONLY_CONTEXT")
    stage = None

    def read_only(service, action, **params):
        nonlocal stage
        key = (service, action)
        storage.require(key in READ_FAILURES, "READONLY_ACTION")
        stage = READ_FAILURES[key]
        return read(service, action, **params)

    try:
        caller = read_only("sts", "get-caller-identity")
        storage.require(caller.get("Account") == account and caller.get("Arn") ==
                        f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/{SESSION}",
                        "READONLY_IDENTITY")
        return reconcile(env, get=get, read=read_only,
                         raw=(directory / "storage.template.json").read_bytes(),
                         manifest=(directory / "storage.manifest.json").read_bytes())
    except guard.Hold as exc:
        if str(exc) in SAFE_REASONS:
            raise
        raise guard.Hold("READONLY_UNCONFIRMED_" + (stage or "INPUT")) from None
    except (OSError, ValueError, TypeError, KeyError, AttributeError, subprocess.SubprocessError):
        raise guard.Hold("READONLY_UNCONFIRMED_" + (stage or "INPUT")) from None


def main():
    try:
        result = inspect(Path(sys.argv[1]), os.environ)
        storage.require(result == contract.OBSERVED_ONLY, "READONLY_RESULT")
    except guard.Hold as exc:
        reason = str(exc)
        known = set(SAFE_REASONS) | {"CLI_WORKFLOW_SCOPE", "READONLY_CONTEXT", "READONLY_RESULT"} | {
            "READONLY_UNCONFIRMED_" + x for x in (*READ_FAILURES.values(), "INPUT")}
        print("HOLD " + (reason if reason in known else "READONLY_UNCONFIRMED"))
        return 2
    except (OSError, IndexError, ValueError):
        print("HOLD READONLY_UNCONFIRMED")
        return 2
    print(result)
    return 0


if __name__ == "__main__":
    sys.exit(main())
