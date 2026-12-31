"""Validate a protected operator's observed stop/window before preparing a write.

No AWS calls. The caller must obtain the observations itself: domain validation
of an evidence object is not authentication of its producer.
"""

from datetime import timedelta
import re

from prepare_held_runtime_source import check

MAX_OBSERVATION_AGE = timedelta(seconds=60)
MIN_TIME_LEFT = timedelta(seconds=45)


def render_live_policy(template, account):
    """Render only the fixed latch document's CloudFormation ARN substitutions."""
    check(type(account) is str and re.fullmatch(r"[0-9]{12}", account) is not None)

    def render(value):
        if type(value) is dict:
            if set(value) == {"Fn::Sub"}:
                raw = value["Fn::Sub"]
                check(type(raw) is str and raw.startswith("arn:${AWS::Partition}:"))
                resolved = raw.replace("${AWS::Partition}", "aws").replace("${AWS::AccountId}", account)
                check("${" not in resolved)
                return resolved
            return {k: render(v) for k, v in value.items()}
        if type(value) is list:
            return [render(v) for v in value]
        return value

    return render(template["Resources"]["ReleaseStop"]["Properties"]["PolicyDocument"])


def require_window(evidence, account, sha, run, attempt, digest, now,
                   stopped_template, window_template, utc):
    """Require the exact verified source, two policy attachments and live window."""
    check(type(evidence) is dict and set(evidence) == {
        "schema", "account", "region", "source", "window", "observedAt",
        "attachments", "stopped", "active", "observedPolicy", "distributionEnabled", "existingVersions",
        "existingDeleteMarkers",
    })
    check(evidence["schema"] == "ipad-game.held-runtime-window.v1"
          and evidence["account"] == account and evidence["region"] == "ap-northeast-1"
          and evidence["source"] == {"sha": sha, "run": run, "attempt": attempt}
          and all(type(evidence["source"][key]) is int for key in ("run", "attempt")))
    win = evidence["window"]
    check(type(win) is dict and set(win) == {"sha256", "start", "expiry"}
          and win["sha256"] == digest)
    start, end, observed = utc(win["start"]), utc(win["expiry"]), utc(evidence["observedAt"])
    check(start <= observed <= now and now - observed <= MAX_OBSERVATION_AGE
          and end - now >= MIN_TIME_LEFT)
    check(evidence["distributionEnabled"] is False and evidence["attachments"] == {
        "roles": ["ipad-game-runtime-ingest", "ipad-game-static-publisher"],
        "groups": [], "users": [], "truncated": False,
    } and evidence["attachments"]["truncated"] is False and all(type(evidence[k]) is int and evidence[k] == 0
              for k in ("existingVersions", "existingDeleteMarkers")))
    expected_active = window_template(digest, win["start"], win["expiry"])
    check(evidence["stopped"] == stopped_template() and evidence["active"] == expected_active)
    policy = evidence["observedPolicy"]
    check(type(policy) is dict
          and set(policy) == {"arn", "beforeDefault", "version", "afterDefault", "document"}
          and policy["arn"] == f"arn:aws:iam::{account}:policy/ipad-game/budget/ipad-game-release-latch-tokyo-v1"
          and type(policy["version"]) is str and re.fullmatch(r"v[1-9][0-9]*", policy["version"]) is not None
          and policy["beforeDefault"] == policy["version"] == policy["afterDefault"]
          and policy["document"] == render_live_policy(expected_active, account))
    return min(end, observed + MAX_OBSERVATION_AGE)


def one_attempt(*, bind, confirm, put_once, get_exact, publish, clock):
    """Orchestrate one protected attempt with trusted callbacks.

    bind independently rechecks current main/Verify and binds the ZIP.
    confirm corroborates live AWS state and gives a hard deadline for the PUT.
    The caller must serialize competing attempts and disable AWS SDK/CLI retries.
    """
    from held_runtime_ingest import descriptor, get_request

    request, data = bind()
    deadline = confirm()
    check(clock() < deadline)
    saved = put_once(request, data)
    # A conflicting/unknown/invalid PUT outcome terminates; never send a second PUT.
    response, downloaded = get_exact(get_request(request, saved))
    verified = descriptor(request, saved, response, downloaded, data)
    # A change to main after the PUT blocks promotion, not honest reporting of the write.
    check(bind() == (request, data))
    publish(verified)


def observe_latch(read, account):
    """Collect the exact IAM managed policy; read is a trusted AWS IAM adapter.

    The adapter must issue these IAM calls directly against the verified account,
    without following a returned URL or automatically dropping pagination.
    This does not inspect the S3 bucket, distribution or CFN stack.
    """
    check(type(account) is str and re.fullmatch(r"[0-9]{12}", account) is not None)
    arn = f"arn:aws:iam::{account}:policy/ipad-game/budget/ipad-game-release-latch-tokyo-v1"
    target = {"PolicyArn": arn}

    def default():
        state = read("GetPolicy", target)["Policy"]
        check(state["Arn"] == arn and state["IsAttachable"] is True)
        check(type(state.get("AttachmentCount")) is int and state["AttachmentCount"] == 2
              and type(state.get("PermissionsBoundaryUsageCount")) is int
              and state["PermissionsBoundaryUsageCount"] == 0)
        version = state["DefaultVersionId"]
        check(type(version) is str and re.fullmatch(r"v[1-9][0-9]*", version) is not None)
        return version

    before = default()
    version = read("GetPolicyVersion", target | {"VersionId": before})["PolicyVersion"]
    check(version["VersionId"] == before and version["IsDefaultVersion"] is True
          and type(version["Document"]) is dict)
    entries = read("ListEntitiesForPolicy", target)
    check(entries["IsTruncated"] is False and not entries.get("Marker")
          and entries["PolicyGroups"] == [] and entries["PolicyUsers"] == []
          and type(entries["PolicyRoles"]) is list and len(entries["PolicyRoles"]) == 2)
    roles = sorted(role["RoleName"] for role in entries["PolicyRoles"])
    check(roles == ["ipad-game-runtime-ingest", "ipad-game-static-publisher"])
    after = default()
    check(before == after)
    return {
        "observedPolicy": {"arn": arn, "beforeDefault": before, "version": version["VersionId"],
                           "afterDefault": after, "document": version["Document"]},
        "attachments": {"roles": roles, "groups": [], "users": [], "truncated": False},
    }


def observe_runtime_bucket(read, account, digest):
    """Read only the exact Tokyo bucket and digest-derived key from a trusted adapter."""
    from prepare_runtime_ingest import request_for_digest

    target = request_for_digest(account, digest)
    scope = {k: target[k] for k in ("Bucket", "ExpectedBucketOwner")}
    check(read("GetBucketVersioning", scope)["Status"] == "Enabled")
    public = read("GetPublicAccessBlock", scope)["PublicAccessBlockConfiguration"]
    flags = {"BlockPublicAcls", "IgnorePublicAcls", "BlockPublicPolicy", "RestrictPublicBuckets"}
    check(type(public) is dict and set(public) == flags and all(public[k] is True for k in flags))
    listing = read("ListObjectVersions", scope | {"Prefix": target["Key"], "MaxKeys": 2})
    check(listing["IsTruncated"] is False and not listing.get("NextKeyMarker")
          and not listing.get("NextVersionIdMarker") and not listing.get("CommonPrefixes")
          and listing["Prefix"] == target["Key"]
          and listing["Name"] == target["Bucket"])
    check(listing.get("Versions", []) == [] and listing.get("DeleteMarkers", []) == [])
    return {"existingVersions": 0, "existingDeleteMarkers": 0}


def protected_cli_reader(profile, *, run=None):
    """Read-only AWS CLI adapter for an already signed-in private operator profile."""
    import json
    import os
    import subprocess
    from verify_lambda_candidate import unique

    check(type(profile) is str and re.fullmatch(r"[A-Za-z0-9_.-]{1,64}", profile) is not None)
    if run is None:
        run = subprocess.run
    operations = {
        "GetPolicy": ("iam", "get-policy", {"PolicyArn"}),
        "GetPolicyVersion": ("iam", "get-policy-version", {"PolicyArn", "VersionId"}),
        "ListEntitiesForPolicy": ("iam", "list-entities-for-policy", {"PolicyArn"}),
        "GetBucketVersioning": ("s3api", "get-bucket-versioning", {"Bucket", "ExpectedBucketOwner"}),
        "GetPublicAccessBlock": ("s3api", "get-public-access-block", {"Bucket", "ExpectedBucketOwner"}),
        "ListObjectVersions": ("s3api", "list-object-versions",
                               {"Bucket", "ExpectedBucketOwner", "Prefix", "MaxKeys"}),
        "GetCallerIdentity": ("sts", "get-caller-identity", set()),
    }

    def read(operation, params):
        check(operation in operations)
        service, cli, keys = operations[operation]
        check(type(params) is dict and set(params) == keys)
        args = ["aws", "--profile", profile, "--region", "ap-northeast-1",
                "--no-cli-pager", "--no-paginate", "--output", "json", service, cli]
        if keys:
            args += ["--cli-input-json", json.dumps(params, separators=(",", ":"))]
        # Prefer the explicit operator profile, never an ambient web identity,
        # endpoint override, or another AWS credential found in the environment.
        env = {k: v for k, v in os.environ.items() if not k.upper().startswith("AWS_")}
        env.update({"AWS_MAX_ATTEMPTS": "1", "AWS_IGNORE_CONFIGURED_ENDPOINT_URLS": "true"})
        try:
            result = run(args, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                         stderr=subprocess.DEVNULL, timeout=15, check=True)
        except subprocess.SubprocessError:
            raise ValueError("Protected AWS read did not complete") from None
        check(0 < len(result.stdout) <= 256 * 1024)
        obj = json.loads(result.stdout, object_pairs_hook=unique)
        check(type(obj) is dict)
        return obj
    return read
