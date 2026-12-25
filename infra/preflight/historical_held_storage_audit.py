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
OUTCOMES = {
    "FRESH_AUDIT_NOT_VISIBLE": "HISTORICAL_AUDIT_NOT_VISIBLE",
    "FRESH_AUDIT_DUPLICATE": "HISTORICAL_AUDIT_DUPLICATE",
    "FRESH_AUDIT_INCOMPLETE": "HISTORICAL_AUDIT_INCOMPLETE",
}
BOUND = "HISTORICAL_AUDIT_ONE_VERIFIED"


def diagnose(env, get=cli.github, read=cli.aws):
    cli.require_owner(env)
    doc = get(URL, env["AUDIT_GITHUB_TOKEN"])
    expected = {
        "id": RUN, "run_attempt": ATTEMPT, "head_branch": "main", "head_sha": HEAD,
        "event": "workflow_dispatch", "status": "completed", "conclusion": "success",
        "run_started_at": START, "updated_at": END,
    }
    storage.require(all(doc.get(key) == value for key, value in expected.items())
                    and doc.get("path") in (binding.PREVIEW, binding.PREVIEW + "@refs/heads/main")
                    and all((doc.get(key) or {}).get("id") == binding.REPO_ID
                            for key in ("repository", "head_repository"))
                    and all((doc.get(key) or {}).get("id") == binding.OWNER_ID
                            and (doc.get(key) or {}).get("login") == "muririn"
                            for key in ("actor", "triggering_actor")), "HISTORICAL_PROVENANCE")

    def read_only(service, op, **params):
        storage.require((service, op) in OPS, "HISTORICAL_READ_ONLY")
        return read(service, op, **params)

    binding.aws_binding(read_only, env["EXPECTED_ACCOUNT"], RUN, ATTEMPT,
                        (binding.aws_stamp(START), binding.aws_stamp(END)))
    return BOUND


def main():
    try:
        result = diagnose(os.environ)
    except guard.Hold as exc:
        result = OUTCOMES.get(str(exc), "HISTORICAL_AUDIT_UNCONFIRMED")
    except (OSError, KeyError, TypeError, ValueError, subprocess.TimeoutExpired):
        result = "HISTORICAL_AUDIT_UNCONFIRMED"
    print(result)
    return 0 if result == BOUND else 2


if __name__ == "__main__":
    sys.exit(main())
