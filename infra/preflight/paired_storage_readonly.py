"""Candidate reconciliation core. No default network adapter or entrypoint."""
import copy
import re

import account_preflight as guard
import audit_held_storage as legacy
import historical_held_storage_audit as newer
import stopped_storage_preview as storage
from historical_held_storage_reconcile import ORIGINAL_SHA256
from inventory_model import classify


def lookup_args(start, end, limit):
    return dict(LookupAttributes=[{"AttributeKey": "EventName", "AttributeValue": "CreateChangeSet"}],
                StartTime=start, EndTime=end, MaxResults=limit)


def reconcile_pair(env, *, get, read, raw, manifest):
    """All I/O is injected. Results are observations, never apply evidence."""
    try:
        return _read_pair(env, get=get, read=read, raw=raw, manifest=manifest)
    except Exception:
        # Public output must not include provider details, identifiers or secrets.
        return "HOLD_PAIR_READ_UNCONFIRMED"


def _read_pair(env, *, get, read, raw, manifest):
    newer.cli.require_owner(env)
    account = env["EXPECTED_ACCOUNT"]
    storage.require(re.fullmatch(r"[0-9]{12}", account), "PAIR_ACCOUNT")
    body = storage.artifact(raw, manifest, ORIGINAL_SHA256, account)
    token = env["AUDIT_GITHUB_TOKEN"]

    def github(url, given_token):
        storage.require(url in (legacy.URL, newer.URL) and given_token == token, "PAIR_GITHUB_SCOPE")
        return get(url, given_token)

    legacy_doc = github(legacy.URL, token)
    storage.require(legacy.github_matches(legacy_doc), "PAIR_LEGACY_PROVENANCE")
    fixed_new_history = lookup_args(newer.START, newer.END, 50)
    new_prefix = f"arn:aws:cloudformation:{storage.REGION}:{account}:changeSet/{storage.CHANGE}-{newer.RUN}-{newer.ATTEMPT}/"
    uuid = r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}"

    def new_history(service, op, **params):
        allowed = ((service, op) == ("cloudtrail", "lookup-events") and params == fixed_new_history
                   or (service, op) == ("cloudformation", "describe-change-set")
                   and set(params) == {"ChangeSetName"}
                   and re.fullmatch(re.escape(new_prefix) + uuid, params.get("ChangeSetName", "")))
        storage.require(allowed, "PAIR_HISTORY_SCOPE")
        return read(service, op, **params)

    _, new_report = newer.observe(env, github, new_history)
    stack, new_id = new_report["StackId"], new_report["ChangeSetId"]
    storage.require(guard.stack_id(account, storage.STACK, stack), "PAIR_STACK_SCOPE")
    old_id, old_stack = legacy.bound_ids(read("cloudtrail", "lookup-events",
                                           **lookup_args(legacy.START, legacy.END, 25)), account)
    storage.require(old_stack in (None, stack) and old_id != new_id, "PAIR_LEGACY_STACK")
    only_stack = {"StackName": stack}
    old_report = read("cloudformation", "describe-change-set", **only_stack, ChangeSetName=old_id)

    def verify_read(service, op, **params):
        allowed = (op == "get-template" and params in
                   [only_stack | {"ChangeSetName": ident, "TemplateStage": "Original"} for ident in (old_id, new_id)]
                   or op in ("describe-stacks", "list-stack-resources", "list-change-sets") and params == only_stack)
        storage.require(service == "cloudformation" and allowed, "PAIR_STACK_READ_SCOPE")
        return read(service, op, **params)

    first = copy.deepcopy(verify_read("cloudformation","list-change-sets",**only_stack))
    new_name = f"{storage.CHANGE}-{newer.RUN}-{newer.ATTEMPT}"
    storage.verify_held(verify_read, stack, old_id, old_report, body)
    storage.verify_held(verify_read, stack, new_id, new_report, body, name=new_name)
    last = verify_read("cloudformation", "list-change-sets", **only_stack)
    return classify(first, last, stack, {old_id: storage.CHANGE, new_id: new_name}, stack_name=storage.STACK)
