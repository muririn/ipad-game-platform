"""Observe the existing held storage stack before planning ZIP bucket creation."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys

import account_preflight as guard
import held_storage_cli as cli
import held_storage_readback as readback
import stopped_storage_preview as storage

WORKFLOW = ".github/workflows/aws-held-zip-readonly.yml"
SESSION = "ipad-held-zip-readonly"
BASE = "7830eff3e744c6409447b9221739982a678c1c7c19f7d5171151127aaf813468"
NEXT = "3bafeffb696109e353615d506652fa2a59b134e563fb6acf314a12c71056416b"
ADD = {"RuntimeArtifacts2D170D86": "AWS::S3::Bucket", "RuntimeArtifactsPolicy77E97721": "AWS::S3::BucketPolicy"}
READS = frozenset({
    ("sts", "get-caller-identity"),
    ("cloudformation", "describe-stacks"), ("cloudformation", "get-template"),
    ("cloudformation", "list-stack-resources"), ("dynamodb", "describe-table"),
    ("dynamodb", "describe-continuous-backups"), ("s3api", "get-public-access-block"),
    ("s3api", "get-bucket-policy-status"), ("cloudfront", "get-distribution"),
})


def load_json(path, limit=51200):
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    guard.require(0 < len(data) <= limit, "ZIP_READ_BODY_SIZE")
    return data


def compare(raw, manifest, proposed, account):
    base = storage.artifact(raw, manifest, BASE, account)
    candidate = json.loads(proposed, object_pairs_hook=guard._unique)
    guard.require(guard.digest(candidate) == NEXT and set(candidate) == {"Resources", "Outputs"}
                  and guard.digest(candidate["Outputs"]) == guard.digest(base["Outputs"]), "ZIP_CANDIDATE_SCOPE")
    old, new = base["Resources"], candidate["Resources"]
    guard.require({k: v["Type"] for k, v in new.items() if k not in old} == ADD
                  and all(k in new and guard.digest(v) == guard.digest(new[k]) for k, v in old.items()),
                  "ZIP_CANDIDATE_DELTA")
    return base


def observe(raw, manifest, proposed, account, cloud=cli.aws):
    guard.require(isinstance(account, str) and re.fullmatch(r"[0-9]{12}", account), "ZIP_READ_ACCOUNT")
    base = compare(raw, manifest, proposed, account)

    def read(service, operation, **params):
        guard.require((service, operation) in READS, "ZIP_READ_OPERATION")
        return cloud(service, operation, **params)

    ident = read("sts", "get-caller-identity")
    guard.require(ident.get("Account") == account and ident.get("Arn") ==
                  f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/{SESSION}", "ZIP_READ_IDENTITY")
    response = read("cloudformation", "describe-stacks", StackName=storage.STACK)
    stacks = response["Stacks"]
    guard.require(not response.get("NextToken") and len(stacks) == 1, "ZIP_READ_STACK_COUNT")
    stack, = stacks
    sid = stack.get("StackId")
    guard.require(stack.get("StackName") == storage.STACK and guard.stack_id(account, storage.STACK, sid)
                  and stack.get("StackStatus") == "CREATE_COMPLETE", "ZIP_READ_STACK_SCOPE")

    def check_original():
        response = read("cloudformation", "get-template", StackName=sid, TemplateStage="Original")
        actual = response["TemplateBody"]
        if isinstance(actual, str):
            actual = json.loads(actual, object_pairs_hook=guard._unique)
        guard.require("Original" in response["StagesAvailable"] and guard.digest(actual) == guard.digest(base),
                      "ZIP_READ_ORIGINAL_MISMATCH")

    check_original()
    readback.verify(account, sid, read)
    check_original()
    return "HELD_ZIP_READ_ONLY_VERIFIED_TWO_ADD_NO_APPLY"


def main():
    try:
        mode, root, candidate = sys.argv[1:]
        root, candidate = Path(root), Path(candidate)
        guard.require(root.is_absolute() and candidate.is_absolute(), "ZIP_READ_PATH")
        raw = load_json(root / "storage.template.json")
        manifest = load_json(root / "storage.manifest.json", 4096)
        proposed = load_json(candidate)
        if mode == "offline":
            compare(raw, manifest, proposed, "0" * 12)
            print("HELD_ZIP_OFFLINE_VERIFIED_TWO_ADD")
        elif mode == "observe":
            env = os.environ
            cli.require_owner(env)
            guard.require(env.get("GITHUB_RUN_ATTEMPT") == "1"
                          and env.get("GITHUB_WORKFLOW_REF") == f"{cli.CANONICAL}/{WORKFLOW}@refs/heads/main"
                          and env.get("GITHUB_WORKFLOW_SHA") == env.get("GITHUB_SHA"), "ZIP_READ_CONTEXT")
            print(observe(raw, manifest, proposed, env.get("EXPECTED_ACCOUNT")))
        else:
            raise guard.Hold("ZIP_READ_CONTEXT")
        return 0
    except guard.Hold as exc:
        if re.fullmatch(r"[A-Z][A-Z_0-9]{1,90}", str(exc)):
            print("HOLD", str(exc))
        else:
            print("HOLD ZIP_READ_UNCONFIRMED")
    except (TypeError, ValueError, AttributeError, KeyError, OSError, subprocess.SubprocessError):
        print("HOLD ZIP_READ_UNCONFIRMED")
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
