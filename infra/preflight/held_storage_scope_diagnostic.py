"""Offline diagnostic for four exact preview attempts; no transport or CLI."""
import json
import re
from typing import NamedTuple

import account_preflight as guard
import audit_held_storage as legacy
import held_storage_binding as binding
import held_storage_cli as cli
import historical_held_storage_audit as older
import stopped_storage_preview as storage

TEMPLATE_SHA = "7830eff3e744c6409447b9221739982a678c1c7c19f7d5171151127aaf813468"


class Candidate(NamedTuple):
    label: str
    run: int
    attempt: int
    head: str
    minimum: str
    maximum: str


CANDIDATES = (
    Candidate("FRESH", 52700654582, 1, "3b3d564c2400a91f27a603f6f7f783639f725f5e",
              "2026-12-30T07:09:00Z", "2026-12-30T07:13:00Z"),
    Candidate("WITHHELD", cli.WITHHELD_RUN, cli.WITHHELD_ATTEMPT, cli.WITHHELD_HEAD,
              cli.WITHHELD_MIN, cli.WITHHELD_MAX),
    Candidate("OLDER", older.RUN, older.ATTEMPT, older.HEAD, older.START, older.END),
)
# These later change sets were verified in preview; their apply workflows stopped
# before any resource write. Neither is an apply target.
# Keep the earlier, four-candidate diagnostic precisely scoped to CANDIDATES.
APPLY_HISTORY = CANDIDATES + (
    Candidate("EXPIRED_AFTER_RECEIPT_HOLD", 52758260722, 1, "335a8b33f64daa9a3faf11bdb9c30faa3e15182b",
              "2026-12-30T13:18:00Z", "2026-12-30T13:21:00Z"),
    Candidate("EXPIRED_AFTER_AUDIT_HOLD", 52768585769, 1, "c34e4fc5626fc1326cc6339a743e3c83d8d9d633",
              "2026-12-30T14:19:00Z", "2026-12-30T14:22:00Z"),
)
AWS_READS = frozenset({
    ("cloudtrail", "lookup-events"), ("cloudformation", "describe-change-set"),
    ("cloudformation", "get-template"), ("cloudformation", "describe-stacks"),
    ("cloudformation", "list-stack-resources"), ("cloudformation", "list-change-sets"),
})
AUDIT_GROUPS = frozenset({
    "EVENT", "REQUEST_STACK", "REQUEST_NAME", "REQUEST_TYPE", "REQUEST_FAILURE_MODE",
    "REQUEST_FLAGS", "REQUEST_EXTRA_OPTIONS", "RESPONSE", "TYPE_INVALID", "TYPE_CONFLICT",
    "TYPE_NON_CREATE", "TYPE_MISSING", "TYPE_ALTERNATE",
})
FIXED_HOLDS = {
    "FRESH_AUDIT_NOT_VISIBLE": "AUDIT_NOT_VISIBLE",
    "FRESH_AUDIT_DUPLICATE": "AUDIT_DUPLICATE",
    "FRESH_AUDIT_INCOMPLETE": "AUDIT_INCOMPLETE",
    "FRESH_STACK_BOUND": "STACK_BINDING_MISMATCH",
    "CHANGE_SET_SCOPE": "CHANGE_SET_MISMATCH",
    "CHANGE_SET_RESOURCES": "RESOURCE_SET_MISMATCH",
    "NON_ADD_CHANGE": "NON_ADD_CHANGE",
    "ORIGINAL_TEMPLATE_MISMATCH": "ORIGINAL_MISMATCH",
    "PREVIEW_STACK_NOT_HELD": "STACK_NOT_HELD",
    "UNEXPECTED_STACK_RESOURCE": "STACK_NOT_EMPTY",
    "PROVENANCE": "GITHUB_PROVENANCE_MISMATCH",
    "WINDOW": "GITHUB_WINDOW_MISMATCH",
    "FAILURE_MODE": "CHANGE_SET_FAILURE_MODE_MISMATCH",
    "AUDIT_TIMESTAMP": "MALFORMED_EVIDENCE",
    "DUPLICATE_FIELD": "MALFORMED_EVIDENCE",
}


class ReadFailure(Exception):
    """Contains no upstream input or exception text."""


def candidate_name(candidate):
    return f"{storage.CHANGE}-{candidate.run}-{candidate.attempt}"


def _audit(candidate, github_get, read, account, body):
    try:
        doc = github_get(f"{binding.API}/actions/runs/{candidate.run}/attempts/{candidate.attempt}")
    except Exception:
        return "GITHUB_READ_FAILED", None
    try:
        start, end = binding.preview_provenance(doc, candidate.head, candidate.run, candidate.attempt, "PROVENANCE")
        lo, hi = binding.stamp(candidate.minimum), binding.stamp(candidate.maximum)
        if candidate.label == "OLDER":
            storage.require((start, end) == (lo, hi), "WINDOW")
        else:
            storage.require(lo <= start <= end <= hi, "WINDOW")
        status, report = binding.historical_observation(read, account, candidate.run, candidate.attempt, (start, end))
        stack, ident = report["StackId"], report["ChangeSetId"]
        storage.require(report.get("OnStackFailure") == "DO_NOTHING"
                        and report.get("DeploymentMode") in (None, ""), "FAILURE_MODE")
        storage.verify_held(read, stack, ident, report, body, name=candidate_name(candidate))
        status_codes = {
            "EXPLICIT_CREATE": "OBSERVED_ONLY",
            "TYPE_MISSING": "TYPE_MISSING_OBSERVED_ONLY",
            "TYPE_ALTERNATE": "TYPE_ALTERNATE_OBSERVED_ONLY",
        }
        return status_codes[status], (stack, ident)
    except binding.AuditScopeHold as exc:
        return ("AUDIT_" + exc.group if exc.group in AUDIT_GROUPS else "AUDIT_UNCLASSIFIED"), None
    except ReadFailure:
        return "AWS_READ_FAILED", None
    except guard.Hold as exc:
        return FIXED_HOLDS.get(str(exc), "EVIDENCE_UNCLASSIFIED"), None
    except (AttributeError, KeyError, TypeError, ValueError):
        return "MALFORMED_EVIDENCE", None


def _legacy(github_get, read, account, body):
    try:
        doc = github_get(legacy.URL)
    except Exception:
        return "GITHUB_READ_FAILED", None
    try:
        storage.require(legacy.github_matches(doc), "PROVENANCE")
        audit = read("cloudtrail", "lookup-events",
                     LookupAttributes=[{"AttributeKey": "EventName", "AttributeValue": "CreateChangeSet"}],
                     StartTime=legacy.START, EndTime=legacy.END, MaxResults=25)
        ident, audit_stack = legacy.bound_ids(audit, account)
        # The legacy binder predates alternate-key checks. Match by its exact token
        # and reject ambiguous/contradictory type evidence before any CFN lookup.
        token = f"held-storage-{legacy.RUN}-{legacy.ATTEMPT}"
        for row in audit["Events"]:
            req = json.loads(row["CloudTrailEvent"], object_pairs_hook=guard._unique).get("requestParameters") or {}
            if req.get("clientToken") == token:
                detail = binding._audit_type(req)
                if detail not in {"TYPE_MISSING", "TYPE_ALTERNATE", "EXPLICIT_CREATE"}:
                    return "AUDIT_" + detail, None
        report = read("cloudformation", "describe-change-set", ChangeSetName=ident)
        stack = report.get("StackId")
        storage.require(isinstance(stack, str) and guard.stack_id(account, storage.STACK, stack)
                        and audit_stack in (None, stack)
                        and binding.stamp(legacy.START) <= binding.aws_stamp(report.get("CreationTime"))
                        <= binding.stamp(legacy.END), "FRESH_STACK_BOUND")
        storage.require(report.get("DeploymentMode") in (None, ""), "FAILURE_MODE")
        storage.verify_held(read, stack, ident, report, body)
        return "LEGACY_OBSERVED_ONLY", (stack, ident)
    except ReadFailure:
        return "AWS_READ_FAILED", None
    except guard.Hold as exc:
        return FIXED_HOLDS.get(str(exc), "LEGACY_EVIDENCE_UNCONFIRMED"), None
    except (AttributeError, KeyError, TypeError, ValueError):
        return "MALFORMED_EVIDENCE", None


def _inventory(proofs, read):
    if not proofs:
        return "STACK_UNPROVEN"
    stacks = {stack for stack, _ in proofs.values()}
    if len(stacks) != 1:
        return "STACK_MISMATCH"
    stack, = stacks
    try:
        page = read("cloudformation", "list-change-sets", StackName=stack)
        rows = page.get("Summaries")
        if page.get("NextToken") or not isinstance(rows, list):
            return "INVENTORY_INCOMPLETE"
        candidates = {storage.CHANGE, *(candidate_name(c) for c in CANDIDATES)}
        names = [row["ChangeSetName"] for row in rows]
        ids = [row["ChangeSetId"] for row in rows]
        if len(set(names)) != len(names) or len(set(ids)) != len(ids):
            return "INVENTORY_DUPLICATE"
        if set(names) - candidates:
            return "OUTSIDE_DIAGNOSTIC_SCOPE"
        if set(names) != candidates or set(names) != set(proofs):
            return "INVENTORY_UNVERIFIED"
        if any(proofs[row["ChangeSetName"]] != (row.get("StackId"), row["ChangeSetId"])
               for row in rows):
            return "INVENTORY_MISMATCH"
        if any(row.get("StackName") != storage.STACK or row.get("Status") != "CREATE_COMPLETE"
               or row.get("ExecutionStatus") != "AVAILABLE"
               or row.get("ParentChangeSetId") is not None or row.get("IncludeNestedStacks") not in (None, False)
               or row.get("RootChangeSetId") not in (None, row["ChangeSetId"]) for row in rows):
            return "INVENTORY_STATE_MISMATCH"
        return "INVENTORY_OBSERVED_ONLY"
    except ReadFailure:
        return "INVENTORY_READ_FAILED"
    except (AttributeError, KeyError, TypeError, ValueError):
        return "MALFORMED_INVENTORY"


def diagnose(raw, manifest, account, github_get, aws_read):
    """Return only fixed (stage, reason) pairs. Adapters are injected; no defaults."""
    try:
        storage.require(isinstance(account, str) and re.fullmatch(r"[0-9]{12}", account), "ACCOUNT")
        body = storage.artifact(raw, manifest, TEMPLATE_SHA, account)
    except (guard.Hold, AttributeError, KeyError, TypeError, ValueError):
        return (("INPUT", "PINNED_TEMPLATE_UNVERIFIED"),)

    def read(service, operation, **kwargs):
        if (service, operation) not in AWS_READS:
            raise ReadFailure
        try:
            return aws_read(service, operation, **kwargs)
        except Exception:
            raise ReadFailure from None

    findings, proofs = [], {}
    for candidate in CANDIDATES:
        status, proof = _audit(candidate, github_get, read, account, body)
        findings.append((candidate.label, status))
        if proof is not None:
            proofs[candidate_name(candidate)] = proof
    status, proof = _legacy(github_get, read, account, body)
    findings.append(("LEGACY", status))
    if proof is not None:
        proofs[storage.CHANGE] = proof
    findings.append(("INVENTORY", _inventory(proofs, read)))
    return tuple(findings)
