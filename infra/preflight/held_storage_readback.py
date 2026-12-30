"""Read-only contract for an applied, still-disabled initial storage stack."""
import re

import account_preflight as guard
import stopped_storage_preview as storage

BLOCKS = {"BlockPublicAcls", "BlockPublicPolicy", "IgnorePublicAcls", "RestrictPublicBuckets"}


def verify(account, stack_id, read):
    """Require service-level evidence; the caller supplies the scoped read adapter."""
    snapshot(account, stack_id, read)
    return "HELD_STORAGE_CREATED_FIVE_VERIFIED_INGRESS_OFF"


def snapshot(account, stack_id, read, *, additions=None):
    """Inspect known physical resources while verifying their live protection settings."""
    check = storage.require
    expected = {**storage.RESOURCES, **(additions or {})}
    status = "UPDATE_COMPLETE" if additions else "CREATE_COMPLETE"
    check(re.fullmatch(r"[0-9]{12}", account) and guard.stack_id(account, storage.STACK, stack_id), "READBACK_TARGET")
    result = read("cloudformation", "describe-stacks", StackName=stack_id)
    rows = result["Stacks"]
    check(not result.get("NextToken") and len(rows) == 1, "READBACK_STACK_COUNT")
    stack, = rows
    check(stack["StackName"] == storage.STACK and stack["StackId"] == stack_id
          and stack["StackStatus"] == status and stack.get("RootId") in (None, stack_id)
          and not any(stack.get(k) for k in ("RoleARN", "ParentId")), "READBACK_STACK_STATE")
    inventory = read("cloudformation", "list-stack-resources", StackName=stack_id)
    items = inventory["StackResourceSummaries"]
    check(not inventory.get("NextToken") and len(items) == len(expected), "READBACK_RESOURCE_COUNT")
    seen = {}
    for row in items:
        logical = row["LogicalResourceId"]
        check(logical not in seen and expected.get(logical) == row["ResourceType"]
              and row["ResourceStatus"] == "CREATE_COMPLETE"
              and isinstance(row["PhysicalResourceId"], str) and bool(row["PhysicalResourceId"]),
              "READBACK_RESOURCE_SET")
        seen[logical] = row["PhysicalResourceId"]
    bucket = f"ipad-game-web-{account}-{storage.REGION}"
    distribution = seen["Cdn9963B1AD"]
    oac = seen["CdnOrigin1S3OriginAccessControl6AC0AEFC"]
    check(seen["Data"] == storage.TABLE and seen["Web3C8945DB"] == bucket
          and re.fullmatch(r"[A-Z0-9]{4,32}", distribution) and re.fullmatch(r"[A-Z0-9]{4,32}", oac),
          "READBACK_PHYSICAL_IDS")
    table = read("dynamodb", "describe-table", TableName=storage.TABLE)["Table"]
    check(table["TableArn"] == f"arn:aws:dynamodb:{storage.REGION}:{account}:table/{storage.TABLE}"
          and table["TableStatus"] == "ACTIVE" and table.get("DeletionProtectionEnabled") is True, "READBACK_TABLE")
    backup = read("dynamodb", "describe-continuous-backups", TableName=storage.TABLE)["ContinuousBackupsDescription"]
    check(backup["ContinuousBackupsStatus"] == "ENABLED"
          and backup["PointInTimeRecoveryDescription"]["PointInTimeRecoveryStatus"] == "ENABLED", "READBACK_RECOVERY")
    bucket_scope = dict(Bucket=bucket, ExpectedBucketOwner=account)
    public = read("s3api", "get-public-access-block", **bucket_scope)["PublicAccessBlockConfiguration"]
    check(set(public) == BLOCKS and all(value is True for value in public.values()), "READBACK_PUBLIC_BLOCK")
    policy = read("s3api", "get-bucket-policy-status", **bucket_scope)["PolicyStatus"]
    check(policy.get("IsPublic") is False, "READBACK_PUBLIC_POLICY")
    edge = read("cloudfront", "get-distribution", Id=distribution)["Distribution"]
    cfg = edge["DistributionConfig"]
    check(edge["Id"] == distribution and edge["ARN"] == f"arn:aws:cloudfront::{account}:distribution/{distribution}"
          and edge["Status"] == "Deployed" and cfg.get("Enabled") is False and not cfg.get("WebACLId"),
          "READBACK_EDGE_NOT_HELD")
    origins = cfg["Origins"]
    check(origins["Quantity"] == 1 and len(origins["Items"]) == 1, "READBACK_ORIGINS")
    origin, = origins["Items"]
    check(origin.get("OriginAccessControlId") == oac
          and origin["DomainName"] == f"{bucket}.s3.{storage.REGION}.amazonaws.com"
          and origin.get("S3OriginConfig", {}).get("OriginAccessIdentity") == "", "READBACK_EDGE_ORIGIN")
    return seen
