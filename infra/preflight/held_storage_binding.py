"""Bind fresh official GitHub and AWS observations, without writing to AWS."""
from datetime import datetime, timedelta
import json
import re

import account_preflight as guard
from audit_held_storage import OWNER_ID, REPO_ID, stamp
import stopped_storage_preview as storage

REPO = "muririn/ipad-game-platform"
PREVIEW = ".github/workflows/aws-held-storage-fresh-preview.yml"
API = f"https://api.github.com/repos/{REPO}"
ARN_ID = r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}"
MAX_AGE = timedelta(minutes=30)


def run_binding(github_get, ref, run, attempt, now):
    """github_get must only read the exact GitHub API URLs (no redirects)."""
    check = storage.require
    check(re.fullmatch(r"[0-9a-f]{40}", ref) and type(run) is int and 0 < run < 10**20
          and type(attempt) is int and 0 < attempt < 10**10, "FRESH_RUN_INPUT")
    head = github_get(f"{API}/git/ref/heads/main")
    check(head.get("ref") == "refs/heads/main" and head.get("object", {}).get("type") == "commit"
          and head.get("object", {}).get("sha") == ref, "FRESH_MAIN_CHANGED")
    doc = github_get(f"{API}/actions/runs/{run}/attempts/{attempt}")
    start, end = preview_provenance(doc, ref, run, attempt)
    check(now - MAX_AGE <= start <= end <= now, "FRESH_RUN_WINDOW")
    return start, end


def preview_provenance(doc, ref, run, attempt, code="FRESH_GITHUB_PROVENANCE"):
    """Bind immutable owner/main preview metadata before checking its age."""
    check = storage.require
    check(doc.get("id") == run and doc.get("run_attempt") == attempt
          and doc.get("path") in (PREVIEW, PREVIEW + "@refs/heads/main")
          and doc.get("head_branch") == "main" and doc.get("head_sha") == ref
          and doc.get("event") == "workflow_dispatch" and doc.get("status") == "completed"
          and doc.get("conclusion") == "success"
          and all((doc.get(k) or {}).get("id") == REPO_ID for k in ("repository", "head_repository"))
          and all((doc.get(k) or {}).get("id") == OWNER_ID and (doc.get(k) or {}).get("login") == "muririn"
                  for k in ("actor", "triggering_actor")), code)
    start, end = stamp(doc.get("run_started_at")), stamp(doc.get("updated_at"))
    return start, end


def aws_stamp(value):
    storage.require(isinstance(value, str) and re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?(?:Z|\+00:00)", value),
        "FRESH_AWS_TIMESTAMP")
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


class AuditScopeHold(guard.Hold):
    """Retain the apply-facing failure code; expose only a fixed diagnostic group."""
    def __init__(self, group):
        super().__init__("FRESH_AUDIT_SCOPE")
        self.group = group


def require_audit_scope(condition, group):
    if not condition:
        raise AuditScopeHold(group)


def aws_binding(read, account, run, attempt, window, *, prove_create=None):
    """A missing type requires independently authenticated exact CREATE evidence."""
    stack, change, _, _ = _aws_binding(read, account, run, attempt, window, historical=False,
                                         prove_create=prove_create)
    return stack, change


def historical_observation(read, account, run, attempt, window):
    """Observe an explicitly bound candidate only; never produce apply proof."""
    _, _, classification, report = _aws_binding(read, account, run, attempt, window, historical=True)
    return classification, report


def diagnostic_observation(read, account, run, attempt, window):
    """Classify type failures on the strict path, without producing apply proof."""
    stack, change, _, report = _aws_binding(
        read, account, run, attempt, window, historical=False, classify_type=True)
    return stack, change, report


def _audit_type(req):
    lower, upper = "changeSetType", "ChangeSetType"
    values = [req[name] for name in (lower, upper) if name in req]
    if not values:
        return "TYPE_MISSING"
    if any(type(value) is not str or value not in {"CREATE", "UPDATE", "IMPORT"} for value in values):
        return "TYPE_INVALID"
    if len(set(values)) != 1:
        return "TYPE_CONFLICT"
    if values[0] != "CREATE":
        return "TYPE_NON_CREATE"
    return "EXPLICIT_CREATE" if lower in req else "TYPE_ALTERNATE"


def _aws_binding(read, account, run, attempt, window, *, historical, classify_type=False, prove_create=None):
    check = storage.require
    check(re.fullmatch(r"[0-9]{12}", account), "FRESH_ACCOUNT")
    start, end = window
    name = f"{storage.CHANGE}-{run}-{attempt}"
    prefix = f"arn:aws:cloudformation:{storage.REGION}:{account}:changeSet/"
    actor = f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/ipad-game-storage-preview"
    token = f"held-storage-{run}-{attempt}"
    to_utc = lambda d: d.strftime("%Y-%m-%dT%H:%M:%SZ")
    audit = read("cloudtrail", "lookup-events",
                 LookupAttributes=[{"AttributeKey": "EventName", "AttributeValue": "CreateChangeSet"}],
                 StartTime=to_utc(start), EndTime=to_utc(end), MaxResults=50)
    check(not audit.get("NextToken") and isinstance(audit.get("Events"), list), "FRESH_AUDIT_INCOMPLETE")
    found = []
    for row in audit["Events"]:
        e = json.loads(row["CloudTrailEvent"], object_pairs_hook=guard._unique)
        req = e.get("requestParameters") or {}
        if req.get("clientToken") != token:
            continue
        response = e.get("responseElements") or {}
        ids = [response[k] for k in ("id", "Id", "changeSetId", "ChangeSetId") if k in response]
        stacks = [response[k] for k in ("stackId", "StackId") if k in response]
        target = req.get("stackName")
        require_audit_scope(e.get("eventSource") == "cloudformation.amazonaws.com" and e.get("eventName") == "CreateChangeSet"
              and e.get("recipientAccountId") == account and e.get("awsRegion") == storage.REGION
              and (e.get("userIdentity") or {}).get("arn") == actor and start <= stamp(e.get("eventTime")) <= end
              and not e.get("errorCode") and not e.get("errorMessage"), "EVENT")
        require_audit_scope(target == storage.STACK or guard.stack_id(account, storage.STACK, target),
                            "REQUEST_STACK")
        require_audit_scope(req.get("changeSetName") == name, "REQUEST_NAME")
        classification = _audit_type(req)
        if historical:
            require_audit_scope(classification in ("EXPLICIT_CREATE", "TYPE_MISSING", "TYPE_ALTERNATE"),
                                classification)
        elif classification != "EXPLICIT_CREATE":
            if not (classification == "TYPE_MISSING" and prove_create is not None and not classify_type):
                raise AuditScopeHold(classification if classify_type else "REQUEST_TYPE")
        require_audit_scope(req.get("onStackFailure") == "DO_NOTHING", "REQUEST_FAILURE_MODE")
        require_audit_scope(all(req.get(k) in (False, None)
                                for k in ("includeNestedStacks", "importExistingResources")), "REQUEST_FLAGS")
        require_audit_scope(not any(req.get(k)
                                    for k in ("roleArn", "roleARN", "resourcesToImport", "usePreviousTemplate")),
                            "REQUEST_EXTRA_OPTIONS")
        require_audit_scope(ids and len(set(ids)) == 1 and len(set(stacks)) <= 1
              and re.fullmatch(re.escape(prefix + name + "/") + ARN_ID, ids[0]), "RESPONSE")
        found.append((ids[0], stacks[0] if stacks else None, target, classification))
    check(bool(found), "FRESH_AUDIT_NOT_VISIBLE")
    check(len(found) == 1, "FRESH_AUDIT_DUPLICATE")
    cid, sid, target, classification = found[0]
    report = read("cloudformation", "describe-change-set", ChangeSetName=cid)
    live = report.get("StackId")
    check(guard.stack_id(account, storage.STACK, live) and sid in (None, live)
          and target in (storage.STACK, live) and report.get("ChangeSetId") == cid
          and report.get("ChangeSetName") == name and report.get("StackName") == storage.STACK
          and start <= aws_stamp(report.get("CreationTime")) <= end, "FRESH_STACK_BOUND")
    if classification == "TYPE_MISSING" and not historical:
        require_audit_scope(prove_create is not None, "REQUEST_TYPE")
        prove_create(target, live, cid)
    return live, cid, classification, report


def verify_inventory(read, stack, current, proven_old=()):
    """Prevent CloudFormation from silently invalidating independent previews.

    Old IDs, if any, must be derived from independent audit of this same stack
    and the exact previously authorized storage-preview operation.
    """
    check = storage.require
    inventory = read("cloudformation", "list-change-sets", StackName=stack)
    check(not inventory.get("NextToken") and isinstance(inventory.get("Summaries"), list), "APPLY_OTHER_PREVIEWS")
    candidates = inventory["Summaries"]
    ids = [r.get("ChangeSetId") for r in candidates]
    check(len(set(ids)) == len(ids) and set(ids) == {current, *proven_old}, "APPLY_OTHER_PREVIEWS")
    for row in candidates:
        check(row.get("StackId") == stack and row.get("StackName") == storage.STACK
              and row.get("Status") == "CREATE_COMPLETE" and row.get("ExecutionStatus") == "AVAILABLE"
              and not any(row.get(k) for k in ("ParentChangeSetId", "IncludeNestedStacks")), "APPLY_OTHER_PREVIEWS")
