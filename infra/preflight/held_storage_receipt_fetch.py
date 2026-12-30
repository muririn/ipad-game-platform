"""Read the exact GitHub preview receipt before AWS credentials are available."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import urllib.parse

import account_preflight as guard
import held_storage_binding as binding
import held_storage_cli as cli
import held_storage_receipt_artifact as artifacts
from stopped_storage_preview import require

APPLY_WORKFLOW = ".github/workflows/aws-held-storage-apply.yml"


def valid_transport_token(token):
    """Accept opaque GitHub tokens safe for a quoted curl stdin header value."""
    return isinstance(token, str) and re.fullmatch(r"[A-Za-z0-9_.-]{20,4096}", token) is not None


def fetch(env, *, run_command=subprocess.run, github=cli.github, now=None):
    cli.require_owner(env)
    require(env.get("GITHUB_RUN_ATTEMPT") == "1" and env.get("GITHUB_WORKFLOW_REF") ==
            f"{cli.CANONICAL}/{APPLY_WORKFLOW}@refs/heads/main"
            and env.get("STORAGE_APPROVAL") == "create-held-storage-only", "RECEIPT_CONTEXT")
    raw_run, raw_attempt = env["STORAGE_PREVIEW_RUN"], env["STORAGE_PREVIEW_ATTEMPT"]
    require(re.fullmatch(r"[1-9][0-9]{0,19}", raw_run) and re.fullmatch(r"[1-9][0-9]{0,9}", raw_attempt),
            "RECEIPT_CONTEXT")
    run, attempt = int(raw_run), int(raw_attempt)
    cli.require_new_run(run)
    head, token = env["GITHUB_SHA"], env["STORAGE_GITHUB_TOKEN"]
    # Treat the credential as opaque: GitHub authenticates it, not this character check.
    require(valid_transport_token(token), "RECEIPT_TOKEN_INPUT")
    now = now or datetime.now(timezone.utc)
    start, end = binding.run_binding(lambda url: github(url, token), head, run, attempt, now)

    listing, download = receipt_transport(run, attempt, token, run_command=run_command)
    return artifacts.read_artifact(run=run, attempt=attempt, head=head, start=start, end=end, now=now,
                                   list_by_name=listing, download=download)


def receipt_transport(run, attempt, token, *, run_command=subprocess.run):
    """Same bounded GitHub artifact transport for apply and observation."""
    require(valid_transport_token(token), "RECEIPT_TOKEN_INPUT")
    def curl(path, limit, *, redirect=False):
        args = ["curl", "--disable", "--silent", "--show-error", "--fail", "--proto", "=https",
                "--proto-redir", "=https", "--max-time", "25", "--max-filesize", str(limit), "--config", "-"]
        if redirect:
            # curl's normal redirect behavior does not forward Authorization to
            # another host. Never use --location-trusted.
            args += ["--location", "--max-redirs", "1"]
        result = run_command(args + [binding.API + path], check=False, timeout=30,
                             input=(f'header = "Authorization: Bearer {token}"\n'
                                    'header = "X-GitHub-Api-Version: 2022-11-28"\n').encode(),
                             stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        require(result.returncode == 0 and 0 < len(result.stdout) <= limit, "RECEIPT_READ")
        return result.stdout

    def listing(ident, name):
        require((ident, name) == (run, artifacts.artifact_name(run, attempt)), "RECEIPT_CONTEXT")
        data = curl(f"/actions/runs/{ident}/artifacts?" + urllib.parse.urlencode({"name": name}), 16384)
        return json.loads(data, object_pairs_hook=guard._unique)

    return listing, lambda ident, limit: curl(f"/actions/artifacts/{ident}/zip", limit, redirect=True)


def main():
    try:
        temp = Path(os.environ["RUNNER_TEMP"])
        require(temp.is_absolute() and temp.is_dir() and not temp.is_symlink(), "RECEIPT_CONTEXT")
        evidence = fetch(os.environ)
        with (temp / "held-verified-create-receipt.json").open("xb") as file:
            file.write(evidence)
        print("CREATE_RECEIPT_ORIGIN_VERIFIED_NO_APPLY")
        return 0
    except Exception:
        print("HOLD CREATE_RECEIPT_NOT_VERIFIED")
        return 2


if __name__ == "__main__":
    sys.exit(main())
