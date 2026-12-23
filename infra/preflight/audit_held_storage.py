"""Read-only correlation of the accepted storage preview with CloudTrail."""
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import urllib.request

import account_preflight as guard
import stopped_storage_preview as storage

RUN, ATTEMPT, WORKFLOW = 51367931592, 1, 465573570
REPO_ID, OWNER_ID = 1499292716, 51231871
SOURCE_SHA = "e483f220899cddc174f1b107196a3a0c8629c3c7"
SOURCE_PATH = ".github/workflows/aws-stopped-storage-preview.yml"
START, END = "2026-12-23T15:24:09Z", "2026-12-23T15:24:34Z"
URL = f"https://api.github.com/repos/muririn/ipad-game-platform/actions/runs/{RUN}/attempts/{ATTEMPT}"
SESSION = "ipad-game-held-storage-audit"
READS = {"cloudtrail": {"lookup-events"}, "sts": {"get-caller-identity"},
         "cloudformation": {"describe-change-set", "get-template", "describe-stacks", "list-stack-resources"}}


def stamp(text):
    if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z", str(text)):
        raise guard.Hold("AUDIT_TIMESTAMP")
    return datetime.strptime(text, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)


def github_matches(doc):
    path = doc.get("path")
    return (doc.get("id") == RUN and doc.get("run_attempt") == ATTEMPT and doc.get("workflow_id") == WORKFLOW
            and path in (SOURCE_PATH, SOURCE_PATH + "@refs/heads/main")
            and doc.get("head_branch") == "main" and doc.get("head_sha") == SOURCE_SHA
            and doc.get("event") == "workflow_dispatch" and doc.get("conclusion") == "success"
            and doc.get("status") == "completed"
            and all((doc.get(key) or {}).get("id") == REPO_ID for key in ("repository", "head_repository"))
            and all((doc.get(key) or {}).get("id") == OWNER_ID and
                    (doc.get(key) or {}).get("login") == "muririn" for key in ("actor", "triggering_actor")))


def fetch_github(token):
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            raise guard.Hold("GITHUB_METADATA_REDIRECT")
    request = urllib.request.Request(URL, headers={
        "Accept": "application/vnd.github+json", "Authorization": "Bearer " + token,
        "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "ipad-game-held-storage-audit",
    })
    with urllib.request.build_opener(NoRedirect).open(request, timeout=20) as response:
        raw = response.read(262145)
    storage.require(len(raw) <= 262144, "GITHUB_METADATA_SIZE")
    return json.loads(raw, object_pairs_hook=guard._unique)


def bound_ids(events, account):
    storage.require(isinstance(events, dict) and not events.get("NextToken")
                    and isinstance(events.get("Events"), list), "AUDIT_INCOMPLETE")
    arn = f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/ipad-game-storage-preview"
    token = f"held-storage-{RUN}-{ATTEMPT}"
    matched = []
    for row in events["Events"]:
        event = json.loads(row["CloudTrailEvent"], object_pairs_hook=guard._unique)
        req = event.get("requestParameters") or {}
        if req.get("clientToken") != token:
            continue
        response = event.get("responseElements") or {}
        ids = [response[key] for key in ("id", "Id", "changeSetId", "ChangeSetId") if key in response]
        stacks = [response[key] for key in ("stackId", "StackId") if key in response]
        start, end = stamp(START), stamp(END)
        storage.require(event.get("eventSource") == "cloudformation.amazonaws.com"
                        and event.get("eventName") == "CreateChangeSet"
                        and event.get("awsRegion") == storage.REGION and event.get("recipientAccountId") == account
                        and (event.get("userIdentity") or {}).get("arn") == arn
                        and start <= stamp(event.get("eventTime")) <= end
                        and not event.get("errorCode") and not event.get("errorMessage")
                        and req.get("stackName") == storage.STACK and req.get("changeSetName") == storage.CHANGE
                        and req.get("changeSetType") in (None, "CREATE")
                        and all(req.get(k) is None for k in ("roleARN", "roleArn", "resourcesToImport"))
                        and all(req.get(k) is None or req.get(k) is False
                                for k in ("includeNestedStacks", "importExistingResources"))
                        and bool(ids) and all(item == ids[0] for item in ids)
                        and (not stacks or all(item == stacks[0] for item in stacks)), "AUDIT_EVENT_SCOPE")
        matched.append((ids[0], stacks[0] if stacks else None))
    storage.require(len(matched) == 1, "AUDIT_NOT_UNIQUE")
    change, stack = matched[0]
    storage.require(isinstance(change, str) and re.fullmatch(
        f"arn:aws:cloudformation:{storage.REGION}:{account}:changeSet/{storage.CHANGE}/"
        + r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", change) is not None, "AUDIT_CHANGE_ID")
    return change, stack


def call(service, action, *args):
    storage.require(action in READS.get(service, set()), "AUDIT_ONLY")
    response = subprocess.run(["aws", "--no-cli-pager", "--no-cli-auto-prompt",
                               "--region", storage.REGION, "--output", "json", service, action, *args],
                              capture_output=True, text=True, timeout=30, check=False,
                              env={**os.environ, "AWS_MAX_ATTEMPTS": "1"})
    storage.require(response.returncode == 0 and not response.stderr.strip(), "READ_NOT_CONFIRMED")
    return json.loads(response.stdout, object_pairs_hook=guard._unique)


def audit(account, body, gh, aws=call):
    storage.require(re.fullmatch(r"[0-9]{12}", account) and github_matches(gh), "GITHUB_PROVENANCE")
    caller = aws("sts", "get-caller-identity")
    storage.require(caller.get("Account") == account and caller.get("Arn") ==
                    f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/{SESSION}", "AUDIT_IDENTITY")
    change, stack = bound_ids(aws("cloudtrail", "lookup-events", "--lookup-attributes",
                     "AttributeKey=EventName,AttributeValue=CreateChangeSet", "--start-time", START,
                     "--end-time", END, "--max-items", "25"), account)
    storage.require(stack is None or guard.stack_id(account, storage.STACK, stack), "AUDIT_STACK_SCOPE")
    report = aws("cloudformation", "describe-change-set", "--stack-name", stack or storage.STACK,
                 "--change-set-name", change)
    live_stack = report.get("StackId")
    storage.require(guard.stack_id(account, storage.STACK, live_stack) and stack in (None, live_stack), "AUDIT_STACK_ID")

    def by_arn(service, action, **kw):
        args = []
        for key, name in (("StackName", "--stack-name"), ("ChangeSetName", "--change-set-name"), ("TemplateStage", "--template-stage")):
            if key in kw:
                args.extend([name, kw[key]])
        return aws(service, action, *args)

    storage.verify_held(by_arn, live_stack, change, report, body)
    return "HELD_STORAGE_AUDIT_BOUND_FIVE_ADD_NO_EXECUTE"


def main():
    try:
        p = Path(sys.argv[1])
        raw = (p / "storage.template.json").read_bytes()
        pin = os.environ["EXPECTED_TEMPLATE_SHA256"]
        account = os.environ["EXPECTED_ACCOUNT"]
        storage.require(hashlib.sha256(raw).hexdigest() == pin, "AUDIT_TEMPLATE_DIGEST")
        body = storage.artifact(raw, (p / "storage.manifest.json").read_bytes(), pin, account)
        verified = fetch_github(os.environ["AUDIT_GITHUB_TOKEN"])
        print(audit(account, body, verified))
        return 0
    except guard.Hold as exc:
        print(f"HOLD {exc}")
    except (ValueError, KeyError, TypeError, AttributeError, IndexError, OSError, subprocess.SubprocessError):
        print("HOLD AUDIT_NOT_CONFIRMED")
    return 2


if __name__ == "__main__":
    sys.exit(main())
