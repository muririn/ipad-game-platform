"""Observe the GitHub-only receipt failure from one historical run. Never yields apply proof."""
from datetime import datetime, timezone
import os
from pathlib import Path
import tempfile

from held_storage_receipt_fetch import cli, binding, artifacts, receipt_transport, require, valid_transport_token

WORKFLOW = ".github/workflows/aws-held-storage-receipt-observe.yml"
RUN = 52758260722
ATTEMPT = 1
HEAD = "335a8b33f64daa9a3faf11bdb9c30faa3e15182b"
INCIDENT = datetime(2026, 12, 30, 13, 20, 57, tzinfo=timezone.utc)


def save_observe(env, data):
    temp = Path(env["RUNNER_TEMP"])
    require(temp.is_absolute() and temp.is_dir() and not temp.is_symlink(), "OBSERVE_TEMP")
    with tempfile.TemporaryFile(dir=temp) as file:
        file.write(data)
        file.seek(0)
        require(file.read(len(data) + 1) == data, "OBSERVE_TEMP")


def observe(env, *, github=cli.github, transport=receipt_transport, save=save_observe,
            emit=print, now=None):
    phase = "CONTEXT"
    try:
        cli.require_owner(env)
        require(env.get("GITHUB_RUN_ATTEMPT") == "1"
                and env.get("GITHUB_WORKFLOW_REF") == f"{cli.CANONICAL}/{WORKFLOW}@refs/heads/main",
                "OBSERVE_CONTEXT")
        phase = "TOKEN_INPUT"
        token = env.get("STORAGE_GITHUB_TOKEN", "")
        require(valid_transport_token(token), "OBSERVE_TOKEN_INPUT")
        phase = "CURRENT_REF"
        head = github(f"{binding.API}/git/ref/heads/main", token)
        require(head.get("ref") == "refs/heads/main" and head.get("object", {}).get("type") == "commit"
                and head.get("object", {}).get("sha") == env["GITHUB_SHA"], "OBSERVE_REF")
        phase = "HISTORICAL_RUN"
        doc = github(f"{binding.API}/actions/runs/{RUN}/attempts/{ATTEMPT}", token)
        start, end = binding.preview_provenance(doc, HEAD, RUN, ATTEMPT)
        # Only a retrospective timing comparison. Use no current Apply workflow or its proof file.
        require(INCIDENT - binding.MAX_AGE <= start <= end <= INCIDENT, "OBSERVE_INCIDENT_WINDOW")
        phase = "ARTIFACT_LIST"
        listing, download = transport(RUN, ATTEMPT, token)

        def listed(run, name):
            nonlocal phase
            item = listing(run, name)
            phase = "ARTIFACT_ORIGIN"
            return item

        def downloaded(ident, limit):
            nonlocal phase
            phase = "ARTIFACT_DOWNLOAD"
            raw = download(ident, limit)
            phase = "ARCHIVE_INTEGRITY"
            return raw

        wall_now = now or datetime.now(timezone.utc)
        require(wall_now >= INCIDENT, "OBSERVE_CLOCK")

        def current_list(run, name):
            item = listed(run, name)
            for entry in item.get("artifacts") or []:
                require(wall_now < binding.aws_stamp(entry.get("expires_at")), "OBSERVE_EXPIRED")
            return item

        data = artifacts.read_artifact(run=RUN, attempt=ATTEMPT, head=HEAD, start=start, end=end,
                                       now=INCIDENT, list_by_name=current_list, download=downloaded)
        phase = "TEMPORARY_STORAGE"
        save(env, data)
    except Exception:
        emit(f"RECEIPT_OBSERVATION_STOP {phase}")
        return 2
    emit("RECEIPT_OBSERVATION_PASS_ONLY")
    return 0


if __name__ == "__main__":
    raise SystemExit(observe(os.environ))
