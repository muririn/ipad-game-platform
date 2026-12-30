"""Offline receipt for an exact fresh held-storage AWS request and response.

This binds content, not origin. A live consumer must first authenticate the
provider artifact, bind its producing attempt, and independently verify AWS
audit and current state before treating the receipt as evidence.
"""
import hashlib
import hmac
import json
import re

import account_preflight as guard
import stopped_storage_preview as storage

REPOSITORY = "muririn/ipad-game-platform"
WORKFLOW = ".github/workflows/aws-held-storage-fresh-preview.yml"
SCHEMA = "held-storage-preview-request-v1"
MAX_RECEIPT = 2048
UUID = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"


def _encode(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True,
                      allow_nan=False).encode("ascii")


def _digest(label, value):
    return hashlib.sha256(label.encode("ascii") + b"\0" + _encode(value)).hexdigest()


def _matches(pattern, value):
    return isinstance(value, str) and re.fullmatch(pattern, value) is not None


def _check(condition):
    storage.require(condition, "PREVIEW_RECEIPT_MISMATCH")


def make_receipt(*, head, run, attempt, account, raw, manifest, pin, request, response):
    """Encode a receipt from the same exact API argument object and AWS response."""
    _check(_matches(r"[0-9a-f]{40}", head) and _matches(r"[0-9]{12}", account)
           and type(run) is int and 0 < run < 10**20
           and type(attempt) is int and 0 < attempt < 10**10
           and isinstance(raw, bytes) and isinstance(manifest, bytes)
           and _matches(r"[0-9a-f]{64}", pin)
           and isinstance(request, dict) and isinstance(response, dict))
    storage.artifact(raw, manifest, pin, account)

    name = f"{storage.CHANGE}-{run}-{attempt}"
    target = request.get("StackName")
    cid, sid = response.get("Id"), response.get("StackId")
    prefix = f"arn:aws:cloudformation:{storage.REGION}:{account}:changeSet/{name}/"
    _check(set(response) == {"Id", "StackId"}
           and isinstance(sid, str) and guard.stack_id(account, storage.STACK, sid)
           and target in (storage.STACK, sid)
           and _matches(re.escape(prefix) + UUID, cid))
    expected = dict(StackName=target, ChangeSetName=name, ChangeSetType="CREATE",
                    TemplateBody=raw.decode("utf-8"), ClientToken=f"held-storage-{run}-{attempt}",
                    IncludeNestedStacks=False, ImportExistingResources=False,
                    OnStackFailure="DO_NOTHING")
    _check(_encode(request) == _encode(expected))

    # Identifiers and request body never leave the receipt generator as raw data.
    return _encode(dict(schema=SCHEMA, repository=REPOSITORY, workflow=WORKFLOW, ref="refs/heads/main",
                        head=head, run=run, attempt=attempt, operation="CREATE", templateSha256=pin,
                        requestSha256=_digest("held-storage-request-v1", request),
                        responseSha256=_digest("held-storage-response-v1", response)))


def verify_receipt(receipt, **observed):
    """Require exact canonical bytes; callers supply independently bound evidence."""
    _check(isinstance(receipt, bytes) and 0 < len(receipt) <= MAX_RECEIPT)
    _check(hmac.compare_digest(receipt, make_receipt(**observed)))
