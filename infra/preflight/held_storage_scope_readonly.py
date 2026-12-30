"""Owner-only adapter for the four pinned scope observations; never applies."""
import json
import os
from pathlib import Path
import re
import subprocess

import account_preflight as guard
import held_storage_cli as cli
import held_storage_scope_diagnostic as diagnostic
from stopped_storage_preview import REGION, STACK, CHANGE as STACK_CHANGE, artifact, require

WORKFLOW = ".github/workflows/aws-held-storage-scope-diagnostic.yml"
SESSION = "ipad-held-storage-scope-ro"
UUID = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
MAX_RESPONSE = 2_000_000


def make_reader(account, *, invoke):
    require(isinstance(account, str) and re.fullmatch(r"[0-9]{12}", account), "ACCOUNT")
    change_prefix = f"arn:aws:cloudformation:{REGION}:{account}:changeSet/"
    change_pattern = re.escape(change_prefix) + "(?:" + "|".join(
        re.escape(name) for name in (STACK_CHANGE, *(diagnostic.candidate_name(c) for c in diagnostic.CANDIDATES))) + ")/" + UUID

    def read(service, operation, **params):
        key = (service, operation)
        require(key in diagnostic.AWS_READS or key == ("sts", "get-caller-identity"), "READ_SCOPE")
        valid = False
        if key == ("sts", "get-caller-identity"):
            valid = not params
        elif key == ("cloudtrail", "lookup-events"):
            require(set(params) == {"LookupAttributes", "StartTime", "EndTime", "MaxResults"} and
                    params["LookupAttributes"] == [{"AttributeKey": "EventName", "AttributeValue": "CreateChangeSet"}],
                    "LOOKUP_SCOPE")
            start, end = (diagnostic.binding.stamp(params[k]) for k in ("StartTime", "EndTime"))
            valid = (type(params["MaxResults"]) is int and (
                params["MaxResults"] == 50 and any(
                    diagnostic.binding.stamp(c.minimum) <= start <= end <= diagnostic.binding.stamp(c.maximum)
                    for c in diagnostic.CANDIDATES)
                or params["MaxResults"] == 25 and (params["StartTime"], params["EndTime"])
                == (diagnostic.legacy.START, diagnostic.legacy.END)))
        else:
            stack, change = params.get("StackName"), params.get("ChangeSetName")
            stack_ok = isinstance(stack, str) and guard.stack_id(account, STACK, stack)
            change_ok = isinstance(change, str) and re.fullmatch(change_pattern, change)
            if operation == "describe-change-set":
                valid = change_ok and (set(params) == {"ChangeSetName"} or (
                    set(params) == {"StackName", "ChangeSetName"} and stack_ok))
            elif operation == "get-template":
                valid = change_ok and stack_ok and params.get("TemplateStage") == "Original" and (
                    set(params) == {"StackName", "ChangeSetName", "TemplateStage"})
            elif operation in ("describe-stacks", "list-stack-resources", "list-change-sets"):
                valid = stack_ok and set(params) == {"StackName"}
        require(valid, "READ_SCOPE")

        args = ["aws", "--region", REGION, "--no-cli-pager", "--no-cli-auto-prompt",
                "--no-paginate", "--output", "json", service, operation]
        if params:
            args += ["--cli-input-json", json.dumps(params)]
        try:
            response = invoke(args)
            data = response.stdout
            require(type(response.returncode) is int and response.returncode == 0
                    and isinstance(data, bytes) and 0 < len(data) <= MAX_RESPONSE, "AWS_READ")
            decoded = json.loads(data, object_pairs_hook=guard._unique)
            require(isinstance(decoded, dict), "AWS_READ")
            return decoded
        except Exception:
            raise guard.Hold("AWS_READ") from None
    return read


def run(env, *, process, fetch):
    cli.require_owner(env)
    require(env.get("GITHUB_RUN_ATTEMPT") == "1" and env.get("GITHUB_WORKFLOW_REF") ==
            f"{cli.CANONICAL}/{WORKFLOW}@refs/heads/main", "WORKFLOW_SCOPE")
    temp = Path(env["RUNNER_TEMP"])
    require(temp.is_absolute(), "ARTIFACT_PATH")
    source = temp / "held-scope-original"

    def read_file(name, limit):
        with (source / name).open("rb") as file:
            return file.read(limit + 1)

    raw = read_file("storage.template.json", 51200)
    manifest = read_file("storage.manifest.json", 4096)
    account = env["EXPECTED_ACCOUNT"]
    require(re.fullmatch(r"[0-9]{12}", account), "ACCOUNT")
    artifact(raw, manifest, diagnostic.TEMPLATE_SHA, account)
    token = env["AUDIT_GITHUB_TOKEN"]
    allowed = {f"{diagnostic.binding.API}/actions/runs/{c.run}/attempts/{c.attempt}"
               for c in diagnostic.CANDIDATES} | {diagnostic.legacy.URL}

    def get(url):
        require(url in allowed and bool(token), "GITHUB_SCOPE")
        return fetch(url, token)

    aws_env = {key: env[key] for key in ("PATH", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN")}
    require(all(aws_env.values()), "SESSION_INPUT")
    aws_env.update(AWS_CONFIG_FILE="/dev/null", AWS_SHARED_CREDENTIALS_FILE="/dev/null",
                   AWS_EC2_METADATA_DISABLED="true", AWS_MAX_ATTEMPTS="1")

    def invoke(args):
        return process(args, env=aws_env, timeout=20, stdin=subprocess.DEVNULL,
                       stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=False)

    reader = make_reader(account, invoke=invoke)
    ident = reader("sts", "get-caller-identity")
    require(ident.get("Account") == account and ident.get("Arn") ==
            f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/{SESSION}", "SESSION_IDENTITY")
    return diagnostic.diagnose(raw, manifest, account, get, reader)


def main(env=os.environ, *, process=subprocess.run, fetch=cli.github, emit=print):
    try:
        output = run(env, process=process, fetch=fetch)
    except Exception:
        emit("INPUT HOLD_READONLY_CONTEXT_UNCONFIRMED")
        return 2
    for stage, status in output:
        emit(f"{stage} {status}")
    # It is a diagnostic receipt, never a deploy-eligibility verdict.
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
