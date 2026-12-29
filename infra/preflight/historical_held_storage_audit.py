"""Diagnose the first held-storage apply without creating any AWS resources."""
import os
import subprocess
import sys

import account_preflight as guard
import held_storage_binding as binding
import held_storage_cli as cli
import stopped_storage_preview as storage

RUN = 51757160783
ATTEMPT = 1
HEAD = "6b3af7019241e78ef73f9f8309f7f0931a7c3510"
START = "2026-12-25T08:42:31Z"
END = "2026-12-25T08:43:20Z"
URL = f"{binding.API}/actions/runs/{RUN}/attempts/{ATTEMPT}"
OPS = {("cloudtrail", "lookup-events"), ("cloudformation", "describe-change-set")}
ADAPTER_ERRORS = (guard.Hold, OSError, KeyError, TypeError, ValueError, subprocess.TimeoutExpired)
READ_ERRORS = {
    ("cloudtrail", "lookup-events"): "HISTORICAL_CLOUDTRAIL_READ_FAILED",
    ("cloudformation", "describe-change-set"): "HISTORICAL_CLOUDFORMATION_READ_FAILED",
}
AUDIT_GROUPS = {
    "EVENT": "HISTORICAL_AUDIT_EVENT_MISMATCH",
    "REQUEST_STACK": "HISTORICAL_AUDIT_REQUEST_STACK_MISMATCH",
    "REQUEST_NAME": "HISTORICAL_AUDIT_REQUEST_NAME_MISMATCH",
    "TYPE_INVALID": "HISTORICAL_AUDIT_TYPE_INVALID",
    "TYPE_CONFLICT": "HISTORICAL_AUDIT_TYPE_CONFLICT",
    "TYPE_NON_CREATE": "HISTORICAL_AUDIT_TYPE_NON_CREATE",
    "REQUEST_FAILURE_MODE": "HISTORICAL_AUDIT_REQUEST_FAILURE_MODE_MISMATCH",
    "REQUEST_FLAGS": "HISTORICAL_AUDIT_REQUEST_FLAGS_MISMATCH",
    "REQUEST_EXTRA_OPTIONS": "HISTORICAL_AUDIT_REQUEST_EXTRA_OPTIONS_MISMATCH",
    "RESPONSE": "HISTORICAL_AUDIT_RESPONSE_MISMATCH",
}
OUTCOMES = {
    key: key for key in (*READ_ERRORS.values(), "HISTORICAL_GITHUB_READ_FAILED",
        "HISTORICAL_PROVENANCE", "HISTORICAL_AUDIT_RECORD_MALFORMED", "HISTORICAL_CHANGESET_INVALID",
        *AUDIT_GROUPS.values())
}
OUTCOMES.update({
    "CLI_WORKFLOW_SCOPE": "HISTORICAL_WORKFLOW_SCOPE_INVALID",
    "HISTORICAL_HELD_REPORT_UNCONFIRMED": "HISTORICAL_HELD_REPORT_UNCONFIRMED",
    "FRESH_ACCOUNT": "HISTORICAL_ACCOUNT_INVALID",
    "FRESH_STACK_BOUND": "HISTORICAL_CHANGESET_INVALID",
    "FRESH_AWS_TIMESTAMP": "HISTORICAL_CHANGESET_INVALID",
    "FRESH_AUDIT_NOT_VISIBLE": "HISTORICAL_AUDIT_NOT_VISIBLE",
    "FRESH_AUDIT_DUPLICATE": "HISTORICAL_AUDIT_DUPLICATE",
    "FRESH_AUDIT_INCOMPLETE": "HISTORICAL_AUDIT_INCOMPLETE",
})
BOUND = "HISTORICAL_AUDIT_ONE_VERIFIED"


def observe(env, get, read):
    cli.require_owner(env)
    try:
        doc = get(URL, env["AUDIT_GITHUB_TOKEN"])
    except ADAPTER_ERRORS:
        raise guard.Hold("HISTORICAL_GITHUB_READ_FAILED") from None
    expected = {
        "id": RUN, "run_attempt": ATTEMPT, "head_branch": "main", "head_sha": HEAD,
        "event": "workflow_dispatch", "status": "completed", "conclusion": "success",
        "run_started_at": START, "updated_at": END,
    }
    storage.require(isinstance(doc, dict)
                    and all(isinstance(doc.get(key), dict) for key in
                            ("repository", "head_repository", "actor", "triggering_actor"))
                    and all(doc.get(key) == value for key, value in expected.items())
                    and doc.get("path") in (binding.PREVIEW, binding.PREVIEW + "@refs/heads/main")
                    and all((doc.get(key) or {}).get("id") == binding.REPO_ID
                            for key in ("repository", "head_repository"))
                    and all((doc.get(key) or {}).get("id") == binding.OWNER_ID
                            and (doc.get(key) or {}).get("login") == "muririn"
                            for key in ("actor", "triggering_actor")), "HISTORICAL_PROVENANCE")

    last_read = None

    def read_only(service, op, **params):
        nonlocal last_read
        storage.require((service, op) in OPS, "HISTORICAL_READ_ONLY")
        last_read = (service, op)
        try:
            return read(service, op, **params)
        except ADAPTER_ERRORS:
            raise guard.Hold(READ_ERRORS[last_read]) from None

    try:
        classification, report = binding.historical_observation(
            read_only, env["EXPECTED_ACCOUNT"], RUN, ATTEMPT,
            (binding.aws_stamp(START), binding.aws_stamp(END)))
        try:
            storage.verify_held_report(report["StackId"], report["ChangeSetId"], report,
                                       name=f"{storage.CHANGE}-{RUN}-{ATTEMPT}")
            storage.require(report.get("OnStackFailure") == "DO_NOTHING"
                            and report.get("DeploymentMode") in (None, ""), "FAILURE_MODE")
        except (guard.Hold, AttributeError, TypeError, ValueError, KeyError):
            raise guard.Hold("HISTORICAL_HELD_REPORT_UNCONFIRMED") from None
    except guard.Hold as exc:
        if last_read == ("cloudtrail", "lookup-events") and str(exc) in {"AUDIT_TIMESTAMP", "DUPLICATE_FIELD"}:
            raise guard.Hold("HISTORICAL_AUDIT_RECORD_MALFORMED") from None
        raise
    except (AttributeError, KeyError, TypeError, ValueError):
        if last_read == ("cloudtrail", "lookup-events"):
            raise guard.Hold("HISTORICAL_AUDIT_RECORD_MALFORMED") from None
        if last_read == ("cloudformation", "describe-change-set"):
            raise guard.Hold("HISTORICAL_CHANGESET_INVALID") from None
        raise
    return classification, report


def diagnose(env, get=cli.github, read=cli.aws):
    classification, _ = observe(env, get, read)
    if classification != "EXPLICIT_CREATE":
        return "HISTORICAL_" + classification + "_HELD_REPORT_ONLY"
    return BOUND


def main(diagnose_run=diagnose):
    try:
        result = diagnose_run(os.environ)
    except binding.AuditScopeHold as exc:
        result = AUDIT_GROUPS.get(exc.group, "HISTORICAL_AUDIT_UNCONFIRMED")
    except guard.Hold as exc:
        result = OUTCOMES.get(str(exc), "HISTORICAL_AUDIT_UNCONFIRMED")
    except (OSError, KeyError, TypeError, ValueError, subprocess.TimeoutExpired):
        result = "HISTORICAL_AUDIT_UNCONFIRMED"
    print(result)
    return 0 if result == BOUND else 2


if __name__ == "__main__":
    sys.exit(main())
