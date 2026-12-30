"""Bound CLI transport. Defining this entry point does not start a deployment."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

import account_preflight as guard
import held_storage_binding as binding
import held_storage_cli as cli
import held_storage_readback as initial
import held_zip_readonly as plan
import held_zip_update as update
import held_zip_update_evidence as evidence
import stopped_storage_preview as storage

WORKFLOW = ".github/workflows/aws-held-zip-update.yml"
SESSION = "ipad-held-zip-update"
READS = plan.READS | {
    ("cloudformation", "describe-change-set"), ("cloudformation", "list-change-sets"),
    ("cloudformation", "describe-stack-events"), ("s3api", "get-bucket-ownership-controls"),
    ("s3api", "get-bucket-policy"), ("s3api", "get-bucket-versioning"), ("s3api", "get-bucket-encryption"),
}
CREATE = ("cloudformation", "create-change-set")
EXECUTE = ("cloudformation", "execute-change-set")


def command(account, name, stack, lane, service, operation, params):
    """Construct exactly one scoped AWS request without shell interpolation."""
    key = service, operation
    allowed = {"read": READS, "create": {CREATE}, "execute": {EXECUTE}}
    guard.require(key in allowed.get(lane, ()), "ZIP_CLI_OPERATION")
    if service == "cloudformation":
        guard.require(params.get("StackName") == stack or (
            operation == "describe-stacks" and params == {"StackName": storage.STACK}
        ), "ZIP_CLI_STACK")
        if operation in ("describe-change-set", "execute-change-set") or "ChangeSetName" in params:
            scope = f"arn:aws:cloudformation:{storage.REGION}:{account}:changeSet/{name}/"
            ident = params.get("ChangeSetName", "")
            guard.require(ident == name if key == CREATE else re.fullmatch(re.escape(scope) + update.ID, ident),
                          "ZIP_CLI_CHANGE_SET")
    if service == "s3api":
        guard.require(params == {"Bucket": params.get("Bucket"), "ExpectedBucketOwner": account}
                      and params["Bucket"] in (evidence.bucket_name(account),
                                               f"ipad-game-web-{account}-{storage.REGION}"), "ZIP_CLI_BUCKET")
    return ["aws", "--region", storage.REGION, "--no-cli-pager", "--no-cli-auto-prompt",
            "--output", "json", "--no-paginate", service, operation, "--cli-input-json", json.dumps(params)]


def run(raw, manifest, candidate, env):
    cli.require_owner(env)
    head = env["GITHUB_SHA"]
    guard.require(env.get("GITHUB_WORKFLOW_REF") == f"{cli.CANONICAL}/{WORKFLOW}@refs/heads/main"
                  and env.get("GITHUB_WORKFLOW_SHA") == head
                  and env.get("ZIP_APPROVED_HEAD") == head, "ZIP_CLI_CONTEXT")
    account = env.get("EXPECTED_ACCOUNT", "")
    guard.require(re.fullmatch(r"[0-9]{12}", account), "ZIP_CLI_ACCOUNT")
    approved = env.get("ZIP_APPROVED_SCOPE")
    guard.require(approved == "add-held-zip-only", "ZIP_UPDATE_APPROVAL")
    run_id, attempt = env.get("GITHUB_RUN_ID"), env.get("GITHUB_RUN_ATTEMPT")
    name = update.change_name(run_id, attempt)
    base = plan.compare(raw, manifest, candidate, account)
    # BASE pins the formatted file bytes, not CloudFormation’s parsed JSON.
    baseline_digest = guard.digest(base)
    ident = cli.aws("sts", "get-caller-identity")
    guard.require(ident.get("Account") == account and ident.get("Arn") ==
                  f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/{SESSION}", "ZIP_CLI_IDENTITY")
    response = cli.aws("cloudformation", "describe-stacks", StackName=storage.STACK)
    guard.require(not response.get("NextToken") and len(response["Stacks"]) == 1, "ZIP_CLI_STACK")
    stack = response["Stacks"][0]["StackId"]
    guard.require(guard.stack_id(account, storage.STACK, stack), "ZIP_CLI_STACK")

    def aws(lane, service, op, **params):
        argv = command(account, name, stack, lane, service, op, params)
        if lane != "read":
            main = cli.github(f"{binding.API}/git/ref/heads/main", env.get("GH_TOKEN"))
            guard.require(main.get("ref") == "refs/heads/main" and main["object"]["sha"] == head, "ZIP_CLI_MAIN")
        r = subprocess.run(argv, capture_output=True, text=True, timeout=30, check=False,
                           env={**env, "AWS_MAX_ATTEMPTS": "1"})
        guard.require(r.returncode == 0 and not r.stderr.strip(), "ZIP_CLI_AWS_UNCONFIRMED")
        if not r.stdout.strip() and (service, op) == EXECUTE:
            return {}
        return json.loads(r.stdout, object_pairs_hook=guard._unique)

    def read(*args, **params):
        return aws("read", *args, **params)

    def precheck():
        evidence.original(read, stack, baseline_digest)
        prior = initial.snapshot(account, stack, read)
        evidence.original(read, stack, baseline_digest)
        return stack, prior

    return update.update_once(account=account, run=run_id, attempt=attempt, approved=approved,
                              candidate_raw=candidate, precheck=precheck, read=read,
                              create=lambda *a, **kw: aws("create", *a, **kw),
                              execute=lambda *a, **kw: aws("execute", *a, **kw),
                              readback=lambda s, p, t: evidence.verify(account, s, p, t, read),
                              sleep=time.sleep)


def main():
    try:
        raw_root, candidate_path = map(Path, sys.argv[1:])
        guard.require(raw_root.is_absolute() and candidate_path.is_absolute(), "ZIP_CLI_PATH")
        result = run(plan.load_json(raw_root / "storage.template.json"),
                     plan.load_json(raw_root / "storage.manifest.json", 4096),
                     plan.load_json(candidate_path), os.environ)
        print(result)
        return 0 if result == "HELD_ZIP_TWO_CREATED_INGRESS_OFF" else 2
    except guard.Hold as exc:
        code = str(exc)
        print("HOLD", code if re.fullmatch(r"[A-Z][A-Z_0-9]{1,90}", code) else "ZIP_CLI_UNCONFIRMED")
    except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError):
        print("HOLD ZIP_CLI_UNCONFIRMED")
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
