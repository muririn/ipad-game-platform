"""Offline-testable reconciliation of the fixed historical change set.

No CLI, credentials, apply inputs, permissions or write path. A reconciliation
result is never accepted as proof for applying this or any other change set.
"""
import held_storage_binding as binding
import historical_held_storage_audit as historical
import stopped_storage_preview as storage

ORIGINAL_SHA256 = "7830eff3e744c6409447b9221739982a678c1c7c19f7d5171151127aaf813468"
OBSERVED_ONLY = "HISTORICAL_ORIGINAL_AND_EMPTY_STACK_VERIFIED_NO_APPLY"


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
    binding.verify_inventory(exact_read, stack, change)
    return OBSERVED_ONLY
