"""Offline contracts for one holder-only application; no credentials or AWS calls."""
from datetime import timedelta
import re

import account_preflight as guard
import audit_held_storage as prior
import stopped_storage_preview as storage

TEMPLATE = "7830eff3e744c6409447b9221739982a678c1c7c19f7d5171151127aaf813468"
AUDIT_RUN = 51372806033
COST_INVENTORY_RUN = 51374766400
# Keep personal approval text, account and full change-set identifiers out of public logs.
RECEIPT_FIELDS = {
    "schemaVersion", "operation", "account", "region", "stackId", "changeSetId", "templateSha256",
    "previewRun", "previewAttempt", "auditRun", "costInventoryRun", "approvedAt", "expiresAt",
    "maxMonthlyProjectJpy", "holdIngress", "noDataUpload", "budgetNotificationPendingAccepted",
}


def approve(receipt, account, stack, change, now):
    require = storage.require
    require(isinstance(receipt, dict) and set(receipt) == RECEIPT_FIELDS, "APPROVAL_SCHEMA")
    require(isinstance(account, str) and re.fullmatch(r"[0-9]{12}", account)
            and receipt["account"] == account and receipt["region"] == storage.REGION
            and guard.stack_id(account, storage.STACK, stack) and receipt["stackId"] == stack,
            "APPROVAL_SCOPE")
    require(isinstance(change, str) and re.fullmatch(
        f"arn:aws:cloudformation:{storage.REGION}:{account}:changeSet/{storage.CHANGE}/"
        + r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", change)
        and receipt["changeSetId"] == change and receipt["templateSha256"] == TEMPLATE,
        "APPROVAL_CANDIDATE")
    require(type(receipt["schemaVersion"]) is int and receipt["schemaVersion"] == 1
            and receipt["operation"] == "execute-verified-held-storage-once"
            and type(receipt["previewRun"]) is int and receipt["previewRun"] == prior.RUN
            and type(receipt["previewAttempt"]) is int and receipt["previewAttempt"] == prior.ATTEMPT
            and type(receipt["auditRun"]) is int and receipt["auditRun"] == AUDIT_RUN
            and type(receipt["costInventoryRun"]) is int and receipt["costInventoryRun"] == COST_INVENTORY_RUN,
            "APPROVAL_PROVENANCE")
    require(all(receipt[k] is True for k in ("holdIngress", "noDataUpload", "budgetNotificationPendingAccepted"))
            and type(receipt["maxMonthlyProjectJpy"]) is int and
            0 < receipt["maxMonthlyProjectJpy"] <= 3000, "APPROVAL_COST_AND_INGRESS")
    issued, expires = prior.stamp(receipt["approvedAt"]), prior.stamp(receipt["expiresAt"])
    require(getattr(now, "tzinfo", None) is not None and issued <= now < expires
            and timedelta(0) < expires - issued <= timedelta(hours=2), "APPROVAL_EXPIRED")
    return "HELD_STORAGE_OWNER_SCOPE_BOUND"


def verify_resources(account, stack, summaries):
    require = storage.require
    require(guard.stack_id(account, storage.STACK, stack) and isinstance(summaries, dict)
            and not summaries.get("NextToken") and isinstance(summaries.get("StackResourceSummaries"), list),
            "APPLY_RESOURCE_SCOPE")
    seen = {}
    for row in summaries["StackResourceSummaries"]:
        logical = row.get("LogicalResourceId")
        physical = row.get("PhysicalResourceId")
        require(logical not in seen and logical in storage.RESOURCES
                and row.get("ResourceType") == storage.RESOURCES[logical]
                and row.get("ResourceStatus") == "CREATE_COMPLETE"
                and isinstance(physical, str) and physical.strip() == physical and bool(physical),
                "APPLY_RESOURCE_SCOPE")
        seen[logical] = physical
    require(set(seen) == set(storage.RESOURCES)
            and seen.get("Data") == storage.TABLE and
            seen.get("Web3C8945DB") == f"ipad-game-web-{account}-{storage.REGION}", "APPLY_RESOURCE_SCOPE")
    return seen


def verify_held_postconditions(physical, table, backups, private, policy, distribution):
    require = storage.require
    gates = ("BlockPublicAcls", "BlockPublicPolicy", "IgnorePublicAcls", "RestrictPublicBuckets")
    require(table.get("TableName") == physical["Data"] and table.get("TableStatus") == "ACTIVE"
            and table.get("DeletionProtectionEnabled") is True
            and (table.get("BillingModeSummary") or {}).get("BillingMode") == "PAY_PER_REQUEST"
            and len(table.get("GlobalSecondaryIndexes") or []) == 1
            and table["GlobalSecondaryIndexes"][0].get("IndexName") == "ScoreRankingV1"
            and table["GlobalSecondaryIndexes"][0].get("IndexStatus") == "ACTIVE"
            and (backups.get("PointInTimeRecoveryDescription") or {}).get("PointInTimeRecoveryStatus") == "ENABLED",
            "APPLY_DATA_PROTECTION")
    require(set(private) == set(gates) and all(private[k] is True for k in gates)
            and policy.get("IsPublic") is False, "APPLY_BUCKET_PRIVACY")
    origins = distribution.get("Origins") or {}
    items = origins.get("Items") or []
    require(distribution.get("Enabled") is False and not distribution.get("WebACLId")
            and (distribution.get("CacheBehaviors") or {}).get("Quantity") == 0
            and origins.get("Quantity") == 1 and len(items) == 1
            and items[0].get("OriginAccessControlId") == physical["CdnOrigin1S3OriginAccessControl6AC0AEFC"]
            and items[0].get("DomainName") == f"{physical['Web3C8945DB']}.s3.{storage.REGION}.amazonaws.com",
            "APPLY_INGRESS_NOT_HELD")
    return "HELD_STORAGE_APPLIED_AND_READBACK_VERIFIED"
