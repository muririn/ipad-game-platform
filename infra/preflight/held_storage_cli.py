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
import audit_held_storage as prior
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


def prior_preview(read, get, account, stack, body, env):
    """Prove only the fixed historical candidates if the inventory lists them."""
    # The diagnostic module depends on this CLI; defer its import to avoid a cycle.
    import historical_held_storage_audit as second

    rows = read("cloudformation", "list-change-sets", StackName=stack)
    storage.require(not rows.get("NextToken") and isinstance(rows.get("Summaries"), list),
                    "CLI_PREVIEW_INVENTORY")
    proven = []

    def candidate(name):
        matches = [item for item in rows["Summaries"] if item.get("ChangeSetName") == name]
        storage.require(len(matches) <= 1, "CLI_PREVIEW_INVENTORY")
        return matches[0] if matches else None

    legacy = candidate(storage.CHANGE)
    if legacy is not None:
        storage.require(prior.github_matches(get(prior.URL)), "CLI_LEGACY_PROVENANCE")
        historical, sid = prior.bound_ids(read("cloudtrail", "lookup-events",
                          LookupAttributes=[{"AttributeKey": "EventName", "AttributeValue": "CreateChangeSet"}],
                          StartTime=prior.START, EndTime=prior.END, MaxResults=25), account)
        storage.require(legacy.get("ChangeSetId") == historical and sid in (None, stack), "CLI_LEGACY_TARGET")
        report = read("cloudformation", "describe-change-set", StackName=stack, ChangeSetName=historical)
        storage.verify_held(read, stack, historical, report, body)
        proven.append(historical)

    name = f"{storage.CHANGE}-{second.RUN}-{second.ATTEMPT}"
    named = candidate(name)
    if named is not None:
        # This is only provenance for an old candidate that won't execute. The
        # separate fresh binding still requires an explicit CREATE audit record.
        _, report = second.observe(env | {"EXPECTED_ACCOUNT": account, "AUDIT_GITHUB_TOKEN": env["STORAGE_GITHUB_TOKEN"]},
                                   lambda url, _token: get(url), read)
        ident = report["ChangeSetId"]
        storage.require(report["StackId"] == stack and named.get("ChangeSetId") == ident
                        and ident not in proven, "CLI_HISTORICAL_TARGET")
        storage.verify_held(read, stack, ident, report, body, name=name)
        proven.append(ident)
    name = f"{storage.CHANGE}-{WITHHELD_RUN}-{WITHHELD_ATTEMPT}"
    withheld = candidate(name)
    if withheld is not None:
        start, end = binding.preview_provenance(get(WITHHELD_URL), WITHHELD_HEAD,
                                               WITHHELD_RUN, WITHHELD_ATTEMPT,
                                               "CLI_WITHHELD_PROVENANCE")
        # Official timestamps narrow the CloudTrail query; the observed run and
        # owner's hold bound its maximum allowed historical search window.
        storage.require(binding.stamp(WITHHELD_MIN) <= start <= end <= binding.stamp(WITHHELD_MAX),
                        "CLI_WITHHELD_WINDOW")
        live, ident = binding.aws_binding(read, account, WITHHELD_RUN, WITHHELD_ATTEMPT, (start, end))
        storage.require(live == stack and withheld.get("ChangeSetId") == ident and ident not in proven,
                        "CLI_WITHHELD_TARGET")
        report = read("cloudformation", "describe-change-set", StackName=stack, ChangeSetName=ident)
        storage.require(report.get("OnStackFailure") == "DO_NOTHING"
                        and report.get("DeploymentMode") in (None, ""), "CLI_WITHHELD_FAILURE_MODE")
        storage.verify_held(read, stack, ident, report, body, name=name)
        proven.append(ident)

    return tuple(proven)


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
    storage.require(run_id != WITHHELD_RUN, "CLI_WITHHELD_PREVIEW_NOT_EXECUTABLE")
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

    stack, change = binding.aws_binding(read, account, run_id, attempt, bounds,
                                        **({"prove_create": prove_create} if evidence is not None else {}))
    old = prior_preview(read, get, account, stack, body, env)

    def execute(service, op, **kw):
        storage.require((service, op) == WRITE and window() == bounds, "CLI_MAIN_OR_PROOF_CHANGED")
        return read(service, op, allow_write=True, **kw)

    return once.apply_once(raw=raw, manifest=manifest, pin=pin, account=account, run_attempt=f"{run_id}-{attempt}",
                           bind_fresh=lambda: (stack, change), read=read, execute=execute, proven_old=old,
                           readback_delays=(10,) * 24, sleep=time.sleep)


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
