"""Pure checks for the held-stack ZIP bucket update. No AWS transport."""
import json
import re

import account_preflight as guard
import held_zip_readonly as plan
import stopped_storage_preview as storage

CHANGE_PREFIX = "held-zip-artifacts-v1"
ID = r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}"


def change_name(run, attempt):
    guard.require(isinstance(run, str) and re.fullmatch(r"[1-9][0-9]{0,19}", run)
                  and attempt == "1", "ZIP_UPDATE_RUN")
    return f"{CHANGE_PREFIX}-{run}-{attempt}"


def verify_report(account, stack, name, change, report):
    guard.require(re.fullmatch(r"[0-9]{12}", account) and guard.stack_id(account, storage.STACK, stack)
                  and re.fullmatch(r"held-zip-artifacts-v1-[1-9][0-9]{0,19}-1", name)
                  and re.fullmatch(re.escape(
                      f"arn:aws:cloudformation:{storage.REGION}:{account}:changeSet/{name}/") + ID, change),
                  "ZIP_UPDATE_IDENTITY")
    guard.require(report.get("ChangeSetName") == name and report.get("ChangeSetId") == change
                  and report.get("StackName") == storage.STACK and report.get("StackId") == stack
                  and report.get("Status") == "CREATE_COMPLETE" and report.get("ExecutionStatus") == "AVAILABLE"
                  and report.get("RootChangeSetId") in (None, change)
                  and report.get("ChangeSetType") in (None, "UPDATE")
                  and report.get("OnStackFailure") in (None, "")
                  and report.get("DeploymentMode") in (None, "")
                  and not any(report.get(k) for k in ("NextToken", "IncludeNestedStacks", "ImportExistingResources",
                                                      "ParentChangeSetId", "RoleARN", "RoleArn", "Parameters",
                                                      "Capabilities")), "ZIP_UPDATE_REPORT")
    changes = report.get("Changes")
    guard.require(isinstance(changes, list) and len(changes) == len(plan.ADD), "ZIP_UPDATE_COUNT")
    seen = {}
    for entry in changes:
        row = entry["ResourceChange"]
        logical = row["LogicalResourceId"]
        guard.require(entry.get("Type") == "Resource" and logical not in seen
                      and row.get("Action") == "Add" and row.get("Replacement") in (None, "False")
                      and row.get("PolicyAction") in (None, "Retain")
                      and not any(row.get(k) for k in ("PhysicalResourceId", "ChangeSetId")),
                      "ZIP_UPDATE_NON_ADD")
        seen[logical] = row["ResourceType"]
    guard.require(seen == plan.ADD, "ZIP_UPDATE_SET")


def verify_original(response):
    body = response["TemplateBody"]
    if isinstance(body, str):
        body = json.loads(body, object_pairs_hook=guard._unique)
    guard.require("Original" in response["StagesAvailable"] and guard.digest(body) == plan.NEXT, "ZIP_UPDATE_ORIGINAL")


def verify_inventory(response, stack, name=None, change=None):
    """Require an empty inventory or the exact current candidate alone."""
    rows = response.get("Summaries")
    guard.require(not response.get("NextToken") and isinstance(rows, list), "ZIP_UPDATE_INVENTORY")
    if name is None and change is None:
        guard.require(not rows, "ZIP_UPDATE_INVENTORY")
        return
    guard.require(bool(name) and bool(change) and len(rows) == 1, "ZIP_UPDATE_INVENTORY")
    row = rows[0]
    guard.require(row.get("StackName") == storage.STACK and row.get("StackId") == stack
                  and row.get("ChangeSetName") == name and row.get("ChangeSetId") == change
                  and row.get("Status") == "CREATE_COMPLETE" and row.get("ExecutionStatus") == "AVAILABLE"
                  and row.get("ParentChangeSetId") is None and row.get("RootChangeSetId") in (None, change)
                  and (row.get("IncludeNestedStacks") is None or row["IncludeNestedStacks"] is False),
                  "ZIP_UPDATE_INVENTORY")


def update_once(*, account, run, attempt, approved, candidate_raw, precheck, read, create, execute,
                readback, sleep):
    """Apply one freshly verified two-add UPDATE. Adapters are injected."""
    guard.require(approved == "add-held-zip-only", "ZIP_UPDATE_APPROVAL")
    guard.require(isinstance(account, str) and re.fullmatch(r"[0-9]{12}", account), "ZIP_UPDATE_IDENTITY")
    name = change_name(run, attempt)
    candidate = json.loads(candidate_raw, object_pairs_hook=guard._unique)
    guard.require(len(candidate_raw) <= 51200 and guard.digest(candidate) == plan.NEXT, "ZIP_UPDATE_ORIGINAL")
    stack, prior = precheck()
    guard.require(guard.stack_id(account, storage.STACK, stack), "ZIP_UPDATE_IDENTITY")
    verify_inventory(read("cloudformation", "list-change-sets", StackName=stack), stack)
    token = "held-zip-" + run + "-" + attempt
    created = create("cloudformation", "create-change-set", StackName=stack, ChangeSetName=name,
                     ChangeSetType="UPDATE", TemplateBody=candidate_raw.decode("utf-8"), ClientToken=token,
                     IncludeNestedStacks=False, ImportExistingResources=False)
    change = created["Id"]
    guard.require(created["StackId"] == stack and isinstance(change, str) and re.fullmatch(re.escape(
        f"arn:aws:cloudformation:{storage.REGION}:{account}:changeSet/{name}/") + ID, change), "ZIP_UPDATE_IDENTITY")
    keys = {"StackName": stack, "ChangeSetName": change}
    for i in range(16):
        description = read("cloudformation", "describe-change-set", **keys)
        if description.get("Status") not in ("CREATE_PENDING", "CREATE_IN_PROGRESS"):
            break
        if i < 15:
            sleep(4)
    verify_report(account, stack, name, change, description)
    verify_original(read("cloudformation", "get-template", **keys, TemplateStage="Original"))
    guard.require(precheck() == (stack, prior), "ZIP_UPDATE_BASE_CHANGED")
    verify_inventory(read("cloudformation", "list-change-sets", StackName=stack), stack, name, change)

    # The response may be missing after an accepted write. Never send it again.
    from held_storage_once import UNCONFIRMED
    try:
        acknowledged = execute("cloudformation", "execute-change-set", **keys, ClientRequestToken=token) == {}
    except UNCONFIRMED:
        acknowledged = False
    for delay in (0, *([10] * 24)):
        if delay:
            sleep(delay)
        try:
            if readback(stack, prior, token) is True:
                return "HELD_ZIP_TWO_CREATED_INGRESS_OFF"
        except UNCONFIRMED:
            continue
    return ("HOLD_ZIP_UPDATE_ACCEPTED_READBACK_PENDING_DO_NOT_RETRY" if acknowledged else
            "HOLD_ZIP_UPDATE_UNKNOWN_READBACK_REQUIRED_DO_NOT_RETRY")
