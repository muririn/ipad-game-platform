"""Offline-testable reconciliation of the fixed historical change set.

No CLI, credentials, apply inputs, permissions or write path. A reconciliation
result is never accepted as proof for applying this or any other change set.
"""
import held_storage_binding as binding
import historical_held_storage_audit as historical
import stopped_storage_preview as storage

ORIGINAL_SHA256 = "7830eff3e744c6409447b9221739982a678c1c7c19f7d5171151127aaf813468"
OBSERVED_ONLY = "HISTORICAL_ORIGINAL_AND_EMPTY_STACK_VERIFIED_NO_APPLY"


INVENTORY_HOLDS = frozenset((
    "INVENTORY_RESPONSE_INVALID", "INVENTORY_PAGE_INCOMPLETE", "INVENTORY_DUPLICATE",
    "INVENTORY_TARGET_MISSING", "INVENTORY_ADDITIONAL_CANDIDATE", "INVENTORY_STATE_MISMATCH",
))


def inventory_reason(response, stack, current):
    """Return a fixed reason only; never echo an ID, token or response value."""
    if not isinstance(response, dict):
        return "INVENTORY_RESPONSE_INVALID"
    if response.get("NextToken"):
        return "INVENTORY_PAGE_INCOMPLETE"
    rows = response.get("Summaries")
    if not isinstance(rows, list) or any(not isinstance(r, dict)
            or not isinstance(r.get("ChangeSetId"), str) or not r["ChangeSetId"] for r in rows):
        return "INVENTORY_RESPONSE_INVALID"
    ids = [r["ChangeSetId"] for r in rows]
    if len(set(ids)) != len(ids):
        return "INVENTORY_DUPLICATE"
    if current not in ids:
        return "INVENTORY_TARGET_MISSING"
    if len(ids) != 1:
        return "INVENTORY_ADDITIONAL_CANDIDATE"
    row = rows[0]
    if (row.get("StackId") != stack or row.get("StackName") != storage.STACK
            or row.get("Status") != "CREATE_COMPLETE" or row.get("ExecutionStatus") != "AVAILABLE"
            or any(row.get(k) for k in ("ParentChangeSetId", "IncludeNestedStacks"))):
        return "INVENTORY_STATE_MISMATCH"
    return None


def reconcile(env, *, get, read, raw, manifest):
    account = env["EXPECTED_ACCOUNT"]
    body = storage.artifact(raw, manifest, ORIGINAL_SHA256, account)
    _, report = historical.observe(env, get, read)
    stack, change = report["StackId"], report["ChangeSetId"]
    name = f"{storage.CHANGE}-{historical.RUN}-{historical.ATTEMPT}"
    stack_only = {"StackName": stack}
    original_only = stack_only | {"ChangeSetName": change, "TemplateStage": "Original"}

    def exact_read(service, operation, **params):
        allowed = {
            "get-template": original_only,
            "describe-stacks": stack_only,
            "list-stack-resources": stack_only,
            "list-change-sets": stack_only,
        }
        storage.require(service == "cloudformation" and operation in allowed
                        and params == allowed[operation], "HISTORICAL_RECONCILE_SCOPE")
        return read(service, operation, **params)

    storage.verify_held(exact_read, stack, change, report, body, name=name)
    # A different ID is not assumed disposable even if its name looks familiar.
    # The strict reconciliation deliberately makes no allowlist exception.
    def classified_read(service, operation, **params):
        response = exact_read(service, operation, **params)
        reason = inventory_reason(response, stack, change)
        storage.require(reason is None, reason)
        return response

    binding.verify_inventory(classified_read, stack, change)
    return OBSERVED_ONLY
