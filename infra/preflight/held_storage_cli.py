"""CLI adapters for the held-storage preview and apply, not a scheduler."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import urllib.request

import account_preflight as guard
import held_storage_binding as binding
import held_storage_once as once
import held_storage_receipt as receipt
import stopped_storage_preview as storage

READS = {
    ("cloudformation", x) for x in ("describe-stack-events", "list-change-sets")
} | {
    ("cloudtrail", "lookup-events"), ("dynamodb", "describe-continuous-backups"),
    ("s3api", "get-public-access-block"), ("s3api", "get-bucket-policy-status"),
    ("cloudfront", "get-distribution"),
}
WRITE = ("cloudformation", "execute-change-set")
CANONICAL = "muririn/ipad-game-platform"
OWNER_ID = "51231871"
REPOSITORY_ID = "1499292716"


def aws(service, op, *, allow_write=False, **params):
    key = (service, op)
    if key in storage.OPERATIONS and key != ("cloudformation", "create-change-set"):
        return storage.call(service, op, **params)
    storage.require(key in READS or (allow_write and key == WRITE), "CLI_OPERATION_DENIED")
    cmd = ["aws", "--region", storage.REGION, "--no-cli-pager", "--no-cli-auto-prompt",
           "--output", "json", "--no-paginate", service, op, "--cli-input-json", json.dumps(params)]
    result = subprocess.run(cmd, capture_output=True, text=True, timeout=45, check=False,
                            env={**os.environ, "AWS_MAX_ATTEMPTS": "1"})
    storage.require(result.returncode == 0 and not result.stderr.strip(), "CLI_RESPONSE_UNCONFIRMED")
    storage.require(bool(result.stdout.strip()) or key == WRITE, "CLI_RESPONSE_UNCONFIRMED")
    return json.loads(result.stdout, object_pairs_hook=guard._unique) if result.stdout.strip() else {}


def github(url, token):
    allowed = re.escape(binding.API) + r"/(?:git/ref/heads/main|actions/runs/[1-9][0-9]{0,19}/attempts/[1-9][0-9]{0,9})"
    storage.require(re.fullmatch(allowed, url) and bool(token), "CLI_GITHUB_URL")
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            raise guard.Hold("CLI_GITHUB_REDIRECT")
    auth = urllib.request.Request(url, headers={"Accept": "application/vnd.github+json",
        "Authorization": "Bearer " + token, "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "ipad-held-storage-bootstrap"})
    with urllib.request.build_opener(NoRedirect).open(auth, timeout=20) as response:
        data = response.read(262145)
    storage.require(0 < len(data) <= 262144, "CLI_GITHUB_SIZE")
    return json.loads(data, object_pairs_hook=guard._unique)


def require_owner(env):
    expected = {
        "GITHUB_REPOSITORY": CANONICAL, "GITHUB_REPOSITORY_ID": REPOSITORY_ID,
        "GITHUB_ACTOR_ID": OWNER_ID, "GITHUB_TRIGGERING_ACTOR": "muririn",
        "GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_REF": "refs/heads/main",
    }
    storage.require(all(env.get(k) == v for k, v in expected.items())
                    and re.fullmatch(r"[0-9a-f]{40}", env.get("GITHUB_SHA", "")), "CLI_WORKFLOW_SCOPE")


# Successful but expired December 30 dry run. Inventory evidence only.
WITHHELD_RUN = 52680005861
WITHHELD_ATTEMPT = 1
WITHHELD_HEAD = "45b2749475031b18c8c8b429c313d78132400c31"
WITHHELD_URL = f"{binding.API}/actions/runs/{WITHHELD_RUN}/attempts/{WITHHELD_ATTEMPT}"
WITHHELD_MIN = "2026-12-30T04:34:00Z"
WITHHELD_MAX = "2026-12-30T04:37:48Z"


def prior_preview(read, get, account, stack, body, current, current_name):
    """Independently observe the six fixed old candidates; none is executable."""
    import held_storage_scope_diagnostic as historical

    old_names = {historical.candidate_name(c) for c in historical.APPLY_HISTORY} | {storage.CHANGE}
    storage.require(current_name not in old_names, "CLI_HISTORICAL_NOT_EXECUTABLE")
    first = preview_snapshot(read, stack, old_names | {current_name})
    storage.require(first[current_name] == current, "CLI_CURRENT_INVENTORY")
    observed = {}
    for candidate in historical.APPLY_HISTORY:
        name = historical.candidate_name(candidate)
        result, proof = historical._audit(candidate, get, read, account, body)
        storage.require(result in ("OBSERVED_ONLY", "TYPE_MISSING_OBSERVED_ONLY", "TYPE_ALTERNATE_OBSERVED_ONLY")
                        and proof == (stack, first[name]), "CLI_HISTORICAL_UNVERIFIED")
        observed[name] = proof[1]
    result, proof = historical._legacy(get, read, account, body)
    storage.require(result == "LEGACY_OBSERVED_ONLY" and proof == (stack, first[storage.CHANGE]),
                    "CLI_HISTORICAL_UNVERIFIED")
    observed[storage.CHANGE] = proof[1]
    return observed


def preview_snapshot(read, stack, names):
    listing = read("cloudformation", "list-change-sets", StackName=stack)
    rows = listing.get("Summaries")
    storage.require(listing.get("NextToken") is None and isinstance(rows, list)
                    and len(rows) == len(names), "CLI_PREVIEW_INVENTORY")
    observed, ids = {}, set()
    for row in rows:
        name, ident = row.get("ChangeSetName"), row.get("ChangeSetId")
        storage.require(isinstance(name, str) and name in names and name not in observed
                        and isinstance(ident, str) and ident not in ids
                        and row.get("StackId") == stack and row.get("StackName") == storage.STACK
                        and row.get("Status") == "CREATE_COMPLETE" and row.get("ExecutionStatus") == "AVAILABLE"
                        and row.get("ParentChangeSetId") is None and row.get("RootChangeSetId") in (None, ident)
                        and (row.get("IncludeNestedStacks") is None or row["IncludeNestedStacks"] is False),
                        "CLI_PREVIEW_INVENTORY")
        ids.add(ident)
        observed[name] = ident
    return observed


def require_new_run(run_id):
    import held_storage_scope_diagnostic as historical
    storage.require(run_id != historical.legacy.RUN and all(c.run != run_id for c in historical.APPLY_HISTORY),
                    "CLI_HISTORICAL_NOT_EXECUTABLE")


PREVIEW_RECEIPT_FILE = "preview-receipt.json"


def preview_with_receipt(raw, manifest, pin, account, env):
    """Write one fixed receipt in a fresh job-private directory after AWS readback."""
    require_owner(env)
    head = env["GITHUB_SHA"]
    storage.require(env.get("GITHUB_WORKFLOW_REF") == f"{CANONICAL}/{receipt.WORKFLOW}@refs/heads/main"
                    and env.get("GITHUB_WORKFLOW_SHA") == head, "PREVIEW_RECEIPT_WORKFLOW")
    run_id, attempt = env.get("GITHUB_RUN_ID", ""), env.get("GITHUB_RUN_ATTEMPT", "")
    storage.require(re.fullmatch(r"[1-9][0-9]{0,19}", run_id) and
                    re.fullmatch(r"[1-9][0-9]{0,9}", attempt), "PREVIEW_RECEIPT_RUN")
    base = Path(env.get("RUNNER_TEMP", ""))
    directory = Path(env.get("STORAGE_RECEIPT_DIRECTORY", ""))
    storage.require(base.is_absolute() and directory.is_absolute() and base in directory.parents,
                    "PREVIEW_RECEIPT_DIRECTORY")
    try:
        storage.require(base.resolve(strict=True) == base and directory.resolve(strict=True) == directory,
                        "PREVIEW_RECEIPT_DIRECTORY")
        fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    except OSError:
        raise guard.Hold("PREVIEW_RECEIPT_DIRECTORY") from None
    try:
        storage.require(os.listdir(fd) == [], "PREVIEW_RECEIPT_DIRECTORY_NOT_EMPTY")

        def write_receipt(request, response):
            data = receipt.make_receipt(head=head, run=int(run_id), attempt=int(attempt),
                                        account=account, raw=raw, manifest=manifest, pin=pin,
                                        request=request, response=response)
            try:
                output = os.open(PREVIEW_RECEIPT_FILE,
                                 os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=fd)
                with os.fdopen(output, "wb") as stream:
                    storage.require(stream.write(data) == len(data), "PREVIEW_RECEIPT_WRITE")
            except OSError:
                raise guard.Hold("PREVIEW_RECEIPT_WRITE") from None

        return storage.preview(raw, manifest, pin, account, f"{run_id}-{attempt}",
                               fresh=True, on_verified=write_receipt)
    finally:
        os.close(fd)


AUDIT_WAIT_DELAYS = (15, 30, 45, 60, 60, 60, 30)


def await_fresh_audit(bind, window, bounds, *, sleep=time.sleep):
    """Wait only for a missing event, never for a rejection or uncertain result."""
    for wait in (*AUDIT_WAIT_DELAYS, None):
        storage.require(window() == bounds, "CLI_MAIN_OR_PROOF_CHANGED")
        try:
            return bind()
        except guard.Hold as exc:
            if str(exc) != "FRESH_AUDIT_NOT_VISIBLE" or wait is None:
                raise
        sleep(wait)
    raise guard.Hold("FRESH_AUDIT_NOT_VISIBLE")


def run(mode, directory, env, read=aws, fetch=github, clock=lambda: datetime.now(timezone.utc)):
    require_owner(env)
    account, pin = env["EXPECTED_ACCOUNT"], env["EXPECTED_TEMPLATE_SHA256"]
    storage.require(directory.is_absolute(), "CLI_ARTIFACT_PATH")
    raw = (directory / "storage.template.json").read_bytes()
    manifest = (directory / "storage.manifest.json").read_bytes()
    if mode == "preview":
        return preview_with_receipt(raw, manifest, pin, account, env)
    storage.require(mode == "apply" and env.get("STORAGE_APPROVAL") == "create-held-storage-only"
                    and env.get("GITHUB_RUN_ATTEMPT") == "1", "CLI_EXPLICIT_SCOPE")
    run_id, attempt = env["STORAGE_PREVIEW_RUN"], env["STORAGE_PREVIEW_ATTEMPT"]
    storage.require(re.fullmatch(r"[1-9][0-9]{0,19}", run_id) and re.fullmatch(r"[1-9][0-9]{0,9}", attempt),
                    "CLI_PREVIEW_INPUT")
    run_id, attempt = int(run_id), int(attempt)
    require_new_run(run_id)
    sha = env["GITHUB_SHA"]

    def get(url):
        return fetch(url, env["STORAGE_GITHUB_TOKEN"])

    def window():
        return binding.run_binding(get, sha, run_id, attempt, clock())

    bounds = window()
    body = storage.artifact(raw, manifest, pin, account)
    evidence = None
    if env.get("GITHUB_WORKFLOW_REF") == f"{CANONICAL}/.github/workflows/aws-held-storage-apply.yml@refs/heads/main":
        root = Path(env["RUNNER_TEMP"])
        path = root / "held-verified-create-receipt.json"
        storage.require(root.is_absolute() and not root.is_symlink()
                        and path.is_file() and not path.is_symlink(), "CLI_RECEIPT_NOT_VERIFIED")
        with path.open("rb") as stream:
            evidence = stream.read(receipt.MAX_RECEIPT + 1)
        storage.require(0 < len(evidence) <= receipt.MAX_RECEIPT, "CLI_RECEIPT_NOT_VERIFIED")

    def prove_create(target, stack, change):
        # Reconstruct from the original pinned bytes and independently bound AWS
        # request/response fields, not from the provider receipt's own claims.
        request = dict(StackName=target, ChangeSetName=f"{storage.CHANGE}-{run_id}-{attempt}",
                       ChangeSetType="CREATE", TemplateBody=raw.decode("utf-8"),
                       ClientToken=f"held-storage-{run_id}-{attempt}", IncludeNestedStacks=False,
                       ImportExistingResources=False, OnStackFailure="DO_NOTHING")
        receipt.verify_receipt(evidence, head=sha, run=run_id, attempt=attempt, account=account,
                               raw=raw, manifest=manifest, pin=pin, request=request,
                               response={"Id": change, "StackId": stack})

    def bind():
        return binding.aws_binding(read, account, run_id, attempt, bounds,
                                   **({"prove_create": prove_create} if evidence is not None else {}))

    stack, change = await_fresh_audit(bind, window, bounds)
    current_name = f"{storage.CHANGE}-{run_id}-{attempt}"
    old = prior_preview(read, get, account, stack, body, change, current_name)
    expected = old | {current_name: change}

    def recheck():
        storage.require(window() == bounds, "CLI_MAIN_OR_PROOF_CHANGED")
        storage.require(preview_snapshot(read, stack, set(expected)) == expected, "CLI_INVENTORY_CHANGED")

    def execute(service, op, **kw):
        storage.require((service, op) == WRITE, "CLI_OPERATION_DENIED")
        return read(service, op, allow_write=True, **kw)

    return once.apply_once(raw=raw, manifest=manifest, pin=pin, account=account, run_attempt=f"{run_id}-{attempt}",
                           bind_fresh=lambda: (stack, change), read=read, execute=execute, proven_old=tuple(old.values()),
                           readback_delays=(10,) * 24, sleep=time.sleep, before_execute=recheck)


def main():
    try:
        mode, path = sys.argv[1:]
        result = run(mode, Path(path), os.environ)
    except guard.Hold as exc:
        result = f"HOLD {exc}"
    except once.UNCONFIRMED:
        result = "HOLD_HELD_STORAGE_CLI_UNCONFIRMED"
    print(result)
    return 0 if result in {"HELD_STORAGE_PREVIEW_VERIFIED_FIVE_ADD_ZERO_DEPLOYED",
                           "HELD_STORAGE_CREATED_FIVE_VERIFIED_INGRESS_OFF"} else 2


if __name__ == "__main__":
    sys.exit(main())
