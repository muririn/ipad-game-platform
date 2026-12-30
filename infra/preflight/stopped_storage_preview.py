"""Create and verify held Tokyo storage change set; never execute or delete."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

import account_preflight as guard
from storage_table_diagnostic import bucket_category as structured_bucket_category
from storage_table_diagnostic import category as structured_table_category

REGION = "ap-northeast-1"
STACK = "ipad-game-app-storage"
TABLE = "ipad-game-data"
CHANGE = "first-storage-held-v1"
RESOURCES = {
    "Cdn9963B1AD": "AWS::CloudFront::Distribution",
    "CdnOrigin1S3OriginAccessControl6AC0AEFC": "AWS::CloudFront::OriginAccessControl",
    "Data": "AWS::DynamoDB::Table",
    "Web3C8945DB": "AWS::S3::Bucket",
    "WebPolicy83ABEB90": "AWS::S3::BucketPolicy",
}
STACK_NAMES = {STACK, "IpadGameStorage", "ipad-game-app-runtime",
               "ipad-game-app-observability", "ipad-game-budget-guard"}
OPERATIONS = {
    ("sts", "get-caller-identity"), ("dynamodb", "describe-table"), ("s3api", "head-bucket"), ("s3api", "list-buckets"),
    *(("cloudformation", name) for name in ("list-stacks", "create-change-set",
      "describe-change-set", "get-template", "describe-stacks", "list-stack-resources")),
}


def require(ok, code):
    if not ok:
        raise guard.Hold(code)


def call(service, operation, *, absent=None, paginate=False, **kw):
    require((service, operation) in OPERATIONS, "OPERATION_OUTSIDE_PREVIEW")
    args = ["aws", "--region", REGION, "--no-cli-pager", "--no-cli-auto-prompt",
            "--output", "json", service, operation]
    is_table_check = (service, operation) == ("dynamodb", "describe-table")
    if is_table_check:
        require(kw == {"TableName": TABLE} and absent is None and not paginate, "TABLE_LOOKUP_SCOPE")
        args += ["--cli-error-format", "json"]
    is_bucket_check = (service, operation) == ("s3api", "head-bucket")
    is_inventory = (service, operation) == ("s3api", "list-buckets")
    if is_bucket_check:
        require(set(kw) == {"Bucket", "ExpectedBucketOwner"} and isinstance(kw["ExpectedBucketOwner"], str)
                and re.fullmatch(r"[0-9]{12}", kw["ExpectedBucketOwner"])
                and kw["Bucket"] == f"ipad-game-web-{kw['ExpectedBucketOwner']}-{REGION}"
                and absent is None and not paginate, "BUCKET_LOOKUP_SCOPE")
        args += ["--cli-error-format", "json"]
    if is_inventory:
        require(set(kw) == {"Prefix"} and re.fullmatch(r"ipad-game-web-[0-9]{12}-ap-northeast-1", kw["Prefix"])
                and paginate and absent is None, "BUCKET_INVENTORY_SCOPE")
        args += ["--page-size", "25", "--max-items", "100"]
    if not paginate:
        args += ["--no-paginate"]
    if kw:
        args += ["--cli-input-json", json.dumps(kw)]
    response = subprocess.run(args, capture_output=True, text=True, timeout=90, check=False,
                              env={**os.environ, "AWS_MAX_ATTEMPTS": "1"})
    if response.returncode:
        if is_table_check:
            outcome = structured_table_category(response)
            if outcome == "ABSENCE_DIAGNOSTIC":
                return None
            raise guard.Hold("AWS_DESCRIBE_TABLE_DENIED" if outcome == "DENIED" else "AWS_DESCRIBE_TABLE_UNCONFIRMED")
        if is_bucket_check:
            outcome = structured_bucket_category(response)
            if outcome == "HEAD_NOT_FOUND":
                return None
            raise guard.Hold("AWS_HEAD_BUCKET_DENIED" if outcome == "DENIED" else "AWS_HEAD_BUCKET_UNCONFIRMED")
        error = response.stderr.strip().removeprefix("aws: [ERROR]: ")
        if absent and not response.stdout.strip() and re.fullmatch(absent, error):
            return None
        code = "DENIED" if re.match(
            r"An error occurred \((?:AccessDenied|AccessDeniedException|UnauthorizedOperation|403)\)", error
        ) else "UNCONFIRMED"
        raise guard.Hold("AWS_" + operation.upper().replace("-", "_") + "_" + code)
    require(not response.stderr.strip(), "AWS_CLI_DIAGNOSTIC")
    return json.loads(response.stdout, object_pairs_hook=guard._unique) if response.stdout.strip() else {}


def artifact(raw, manifest, pin, account):
    require(re.fullmatch(r"[0-9a-f]{64}", pin) and len(raw) <= 51200 and
            hashlib.sha256(raw).hexdigest() == pin, "CANDIDATE_DIGEST")
    want = dict(schemaVersion=1, stackName=STACK, region=REGION, templateFile="storage.template.json",
                templateSha256=pin, operation="candidate-only", ingress="held", awsExecuted=False)
    require(len(manifest) <= 4096 and guard.digest(json.loads(manifest, object_pairs_hook=guard._unique)) ==
            guard.digest(want), "CANDIDATE_MANIFEST")
    body = json.loads(raw, object_pairs_hook=guard._unique)
    require(set(body) == {"Resources", "Outputs"}, "TEMPLATE_ROOT")
    rows = guard.template(account, STACK, body)
    require({k: v["Type"] for k, v in rows.items()} == RESOURCES, "RESOURCE_SET")
    edge = rows["Cdn9963B1AD"]["Properties"]["DistributionConfig"]
    require(edge["Enabled"] is False and not edge.get("WebACLId") and len(edge["Origins"]) == 1
            and not edge.get("CacheBehaviors") and
            set(body["Outputs"]) == {"HeldDistributionHostname", "ReleaseBucket", "ReleaseDistributionId"},
            "INGRESS_NOT_HELD")
    return body


def fresh_preview_target(aws, account, rows):
    """Identify either an unused stack name or the one exact empty CREATE review."""
    require(not rows.get("NextToken") and isinstance(rows["StackSummaries"], list), "STACK_LIST_INCOMPLETE")
    related = [r for r in rows["StackSummaries"]
               if r["StackName"] in STACK_NAMES and r["StackStatus"] != "DELETE_COMPLETE"]
    if not related:
        return STACK
    require(len(related) == 1 and related[0]["StackName"] == STACK
            and related[0]["StackStatus"] == "REVIEW_IN_PROGRESS", "STACK_EXISTS_OR_IN_PROGRESS")
    sid = related[0]["StackId"]
    require(guard.stack_id(account, STACK, sid), "PREVIEW_IDENTITY")
    require_empty_review(aws, sid)
    return sid


def require_empty_review(aws, sid):
    description = aws("cloudformation", "describe-stacks", StackName=sid)
    require(not description.get("NextToken") and len(description["Stacks"]) == 1, "PREVIEW_STACK_NOT_HELD")
    stack, = description["Stacks"]
    require(stack["StackName"] == STACK and stack["StackId"] == sid and stack["StackStatus"] == "REVIEW_IN_PROGRESS"
            and stack.get("RootId") in (None, sid)
            and not any(stack.get(k) for k in ("Outputs", "RoleARN", "ParentId")), "PREVIEW_STACK_NOT_HELD")
    contents = aws("cloudformation", "list-stack-resources", StackName=sid)
    require(not contents.get("NextToken") and contents["StackResourceSummaries"] == [], "UNEXPECTED_STACK_RESOURCE")


def require_storage_absent(aws, account):
    require(aws("dynamodb", "describe-table", TableName=TABLE) is None, "TABLE_EXISTS")
    bucket = f"ipad-game-web-{account}-{REGION}"
    require(aws("s3api", "head-bucket", Bucket=bucket, ExpectedBucketOwner=account) is None, "BUCKET_EXISTS")
    inventory = aws("s3api", "list-buckets", Prefix=bucket, paginate=True)
    require(isinstance(inventory, dict) and set(inventory) <= {"Buckets", "Owner", "Prefix", "ContinuationToken", "NextToken"}
            and not inventory.get("ContinuationToken") and not inventory.get("NextToken")
            and inventory.get("Prefix", bucket) == bucket and inventory.get("Buckets") == [], "BUCKET_INVENTORY_NOT_EMPTY_OR_UNCONFIRMED")


def preview(raw, manifest, pin, account, run, aws=call, sleep=time.sleep, *, fresh=False, on_verified=None):
    require(on_verified is None or (fresh and callable(on_verified)), "PREVIEW_RECEIPT_CALLBACK")
    require(re.fullmatch(r"[0-9]{12}", account) and re.fullmatch(r"[0-9]+-[0-9]+", run)
            and len(run) <= 48, "ACCOUNT_OR_RUN")
    body = artifact(raw, manifest, pin, account)
    identity = aws("sts", "get-caller-identity")
    require(identity["Account"] == account and identity["Arn"] ==
            f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/ipad-game-storage-preview",
            "IDENTITY_MISMATCH")
    rows = aws("cloudformation", "list-stacks", paginate=True)
    name = CHANGE
    target = STACK
    if fresh:
        target = fresh_preview_target(aws, account, rows)
        name = f"{CHANGE}-{run}"
    else:
        require(not rows.get("NextToken") and all(r["StackName"] not in STACK_NAMES or r["StackStatus"] == "DELETE_COMPLETE"
                for r in rows["StackSummaries"]), "STACK_EXISTS_OR_IN_PROGRESS")
    require_storage_absent(aws, account)
    if target != STACK:
        require_empty_review(aws, target)
    request = dict(StackName=target, ChangeSetName=name, ChangeSetType="CREATE",
                   TemplateBody=raw.decode("utf-8"), ClientToken="held-storage-" + run,
                   IncludeNestedStacks=False, ImportExistingResources=False,
                   **({"OnStackFailure": "DO_NOTHING"} if fresh else {}))
    result = aws("cloudformation", "create-change-set", **request)
    cid, sid = result["Id"], result["StackId"]
    stem = f"arn:aws:cloudformation:{REGION}:{account}:"
    require(guard.stack_id(account, STACK, sid) and target in (STACK, sid) and re.fullmatch(
        stem + f"changeSet/{name}/" + r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", cid), "PREVIEW_IDENTITY")
    for _ in range(40):
        report = aws("cloudformation", "describe-change-set", StackName=sid, ChangeSetName=cid)
        if report["Status"] not in {"CREATE_PENDING", "CREATE_IN_PROGRESS"}:
            break
        sleep(3)
    outcome = verify_held(aws, sid, cid, report, body, name=name)
    if on_verified is not None:
        on_verified(request, result)
    return outcome


def verify_held_report(sid, cid, report, *, name=CHANGE):
    require(report["Status"] == "CREATE_COMPLETE" and report["ExecutionStatus"] == "AVAILABLE"
            and report["ChangeSetId"] == cid and report["ChangeSetName"] == name
            and report["StackId"] == sid and report["StackName"] == STACK
            and report.get("RootChangeSetId") in (None, cid)
            and not any(report.get(key) for key in ("NextToken", "IncludeNestedStacks", "ImportExistingResources",
            "ParentChangeSetId", "RoleARN", "RoleArn", "Parameters", "Capabilities")), "CHANGE_SET_SCOPE")
    seen = {}
    for change in report["Changes"]:
        row = change["ResourceChange"]
        logical = row["LogicalResourceId"]
        require(change["Type"] == "Resource" and row["Action"] == "Add" and logical not in seen
                and row.get("Replacement") in (None, "False")
                and not change.get("HookInvocationCount") and not any(row.get(k) for k in (
                    "PhysicalResourceId", "ChangeSetId", "HookInvocationCount", "PolicyAction", "BeforeContext")),
                "NON_ADD_CHANGE")
        seen[logical] = row["ResourceType"]
    require(seen == RESOURCES, "CHANGE_SET_RESOURCES")


def verify_held(aws, sid, cid, report, body, *, name=CHANGE):
    verify_held_report(sid, cid, report, name=name)
    actual = aws("cloudformation", "get-template", StackName=sid, ChangeSetName=cid, TemplateStage="Original")
    original = actual["TemplateBody"]
    if isinstance(original, str):
        original = json.loads(original, object_pairs_hook=guard._unique)
    require("Original" in actual["StagesAvailable"] and guard.digest(original) == guard.digest(body),
            "ORIGINAL_TEMPLATE_MISMATCH")
    require_empty_review(aws, sid)
    return "HELD_STORAGE_PREVIEW_VERIFIED_FIVE_ADD_ZERO_DEPLOYED"


if __name__ == "__main__":
    try:
        artifact_dir, = sys.argv[1:]
        directory = Path(artifact_dir)
        require(directory.is_absolute(), "ARTIFACT_PATH")
        print(preview((directory / "storage.template.json").read_bytes(),
                      (directory / "storage.manifest.json").read_bytes(),
                      os.environ["EXPECTED_TEMPLATE_SHA256"], os.environ["EXPECTED_ACCOUNT"],
                      os.environ["GITHUB_RUN_ID"] + "-" + os.environ["GITHUB_RUN_ATTEMPT"]))
    except guard.Hold as error:
        print(f"HOLD {error}")
        sys.exit(2)
    except (KeyError, TypeError, ValueError, IndexError, OSError, subprocess.SubprocessError):
        print("HOLD PREVIEW_NOT_CONFIRMED")
        sys.exit(2)
