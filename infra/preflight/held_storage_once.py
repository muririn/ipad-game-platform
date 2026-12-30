"""Single-dispatch application core; no live I/O adapter or CLI entry point."""
import hashlib
import re
import subprocess

import account_preflight as guard
import held_storage_readback as readback
from held_storage_binding import verify_inventory
import stopped_storage_preview as storage

SESSION = "ipad-game-held-storage-apply"
UNCONFIRMED = (guard.Hold, KeyError, TypeError, ValueError, IndexError, AttributeError, OSError, subprocess.SubprocessError)


def apply_once(*, raw, manifest, pin, account, run_attempt, bind_fresh, read, execute, proven_old=(), readback_delays=(), sleep=None, before_execute=None):
    """The caller must bind the fresh official GitHub and CloudTrail observations.

    The only allowed write callback is the single ExecuteChangeSet request. A
    caller receiving an uncertain response must retain this operation's identity
    and use read-only reconciliation, not call this function again.
    """
    check = storage.require
    check(re.fullmatch(r"[0-9]{12}", account) and
          re.fullmatch(r"[1-9][0-9]{0,19}-[1-9][0-9]{0,9}", run_attempt), "APPLY_SCOPE")
    body = storage.artifact(raw, manifest, pin, account)
    identity = read("sts", "get-caller-identity")
    check(identity.get("Account") == account and identity.get("Arn") ==
          f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/{SESSION}", "APPLY_IDENTITY")
    stack, change = bind_fresh()
    name = f"{storage.CHANGE}-{run_attempt}"
    prefix = f"arn:aws:cloudformation:{storage.REGION}:{account}:changeSet/{name}/"
    check(guard.stack_id(account, storage.STACK, stack) and re.fullmatch(
        re.escape(prefix) + r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", change), "APPLY_PROVENANCE_TARGET")
    selector = dict(StackName=stack, ChangeSetName=change)
    storage.require_storage_absent(read, account)
    report = read("cloudformation", "describe-change-set", **selector)
    check(report.get("OnStackFailure") == "DO_NOTHING"
          and report.get("DeploymentMode") in (None, ""), "APPLY_FAILURE_MODE")
    storage.verify_held(read, stack, change, report, body, name=name)
    verify_inventory(read, stack, change, proven_old)
    if before_execute is not None:
        before_execute()
    token = "held-storage-apply-" + hashlib.sha256(change.encode()).hexdigest()[:32]
    try:
        result = execute("cloudformation", "execute-change-set", **selector, ClientRequestToken=token)
        acknowledged = result == {}
    except UNCONFIRMED:
        acknowledged = False
    for delay in (0, *readback_delays):
        if delay:
            sleep(delay)
        try:
            outcome = readback.verify(account, stack, read)
            evidence = read("cloudformation", "describe-stack-events", StackName=stack)
            check(not evidence.get("NextToken") and sum(
                row.get("StackId") == stack and row.get("PhysicalResourceId") == stack
                and row.get("ResourceType") == "AWS::CloudFormation::Stack"
                and row.get("LogicalResourceId") == storage.STACK
                and row.get("ResourceStatus") == "CREATE_COMPLETE" and row.get("ClientRequestToken") == token
                for row in evidence["StackEvents"]) == 1, "APPLY_EVENT_NOT_BOUND")
            return outcome
        except UNCONFIRMED:
            pass
    return ("HOLD_APPLY_ACCEPTED_READBACK_PENDING_DO_NOT_RETRY" if acknowledged else
            "HOLD_APPLY_UNKNOWN_READBACK_REQUIRED_DO_NOT_RETRY")
