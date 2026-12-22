"""Remove the one owner-approved, failed bootstrap; never alter app stacks."""
import json
import os
import re
import subprocess
import sys
import time

import apply_stopped_release as a
import stopped_release_preview as p

CHECK = "ipad-game-stopped-inspect"
DELETE = "ipad-game-stopped-cleanup"
TOKEN = "owner-approved-stopped-cleanup-51095338383"
RETRY_TOKEN = "owner-approved-stopped-cleanup-51123393917-retain-absent"
RETAIN = ("StaticPublisher", "RuntimeIngest")
PREFIX = "HOLD_STOPPED_CLEANUP_"
READ = ("DescribeStacks", "GetTemplate", "ListStackResources", "ListChangeSets", "DescribeStackEvents")


def scoped(account, stack, write=False):
    root = a.cf_arn(account) + "stack/" + p.STACK + "/"
    if not p.arn_matches(stack, root) and (write or stack != root + "*"):
        raise ValueError
    roles, stop = a.iam_targets(account, a.template())
    paths = list(roles.values())
    bare = [f"arn:aws:iam::{account}:role/" + v.rsplit("/", 1)[-1] for v in paths]

    def grant(actions, targets, condition=None):
        return {"Effect": "Allow", "Action": actions, "Resource": targets,
                **({"Condition": condition} if condition else {})}

    statements = [grant(["cloudformation:" + v for v in READ], stack),
                  grant("iam:GetRole", paths + bare),
                  grant(a.POLICY_READ + ["iam:ListPolicyVersions"], stop)]
    if write:
        statements.extend([
            grant("cloudformation:DeleteStack", stack),
            grant(["iam:DeletePolicy", "iam:ListPolicyVersions"], stop, a.FAS),
        ])
    data = json.dumps({"Version": "2012-10-17", "Statement": statements}, separators=(",", ":"))
    if len(data) > 2048:
        raise ValueError
    return data


def caller(invoke, account, session):
    who = p.get_json(invoke, "sts", "get-caller-identity")
    if (who["Account"] != account or
            who["Arn"] != f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/{session}"):
        raise ValueError


def service_error(result):
    if result.returncode == 0:
        return None, None
    try:
        payload = p.strict_json(result.stderr)
        code, message = payload["Code"], payload["Message"]
        if isinstance(message, str) and isinstance(code, str) and re.fullmatch(r"[A-Za-z0-9]+", code):
            return code, message
    except (ValueError, KeyError, TypeError):
        pass
    return None, None


def missing(result, code):
    observed, _ = service_error(result)
    return observed == code


def read_failed_stack(invoke, account, session, bound=None, mark=lambda _: None):
    caller(invoke, account, session)
    get = lambda svc, op, *args: p.get_json(invoke, svc, op, *args)
    mark("STACK")
    response = get("cloudformation", "describe-stacks", "--stack-name", bound or p.STACK)
    rows = response["Stacks"]
    if len(rows) != 1 or response.get("NextToken"):
        raise ValueError
    row, = rows
    stack = row["StackId"]
    if (not p.arn_matches(stack, a.cf_arn(account) + "stack/" + p.STACK + "/")
            or stack != (bound or stack) or row["StackName"] != p.STACK
            or row["StackStatus"] != "DELETE_FAILED" or row.get("RoleARN")
            or row.get("ParentId") is not None or row.get("RootId") not in (None, stack)
            or row.get("EnableTerminationProtection") is not False
            or not a.window_ok(p.OLD, row["CreationTime"])
            or not p.parameters(row["Parameters"])):
        raise ValueError
    return stack


def check(invoke, account, session, bound=None, mark=lambda _: None):
    stack = read_failed_stack(invoke, account, session, bound, mark)
    get = lambda svc, op, *args: p.get_json(invoke, svc, op, *args)
    mark("TEMPLATE")
    body = a.template()
    original = get("cloudformation", "get-template", "--stack-name", stack, "--template-stage", "Original")
    observed = original["TemplateBody"]
    if isinstance(observed, str):
        observed = p.strict_json(observed)
    if not isinstance(observed, dict) or observed != body:
        raise ValueError
    changes = get("cloudformation", "list-change-sets", "--stack-name", stack, "--no-paginate")
    if changes["Summaries"] != [] or changes.get("NextToken"):
        raise ValueError
    mark("INVENTORY")
    roles, policy = a.iam_targets(account, body)
    inventory = get("cloudformation", "list-stack-resources", "--stack-name", stack, "--no-paginate")
    resources = inventory["StackResourceSummaries"]
    if inventory.get("NextToken") or not 1 <= len(resources) <= 3:
        raise ValueError
    seen = set()
    for item in resources:
        key = item["LogicalResourceId"]
        physical = item.get("PhysicalResourceId")
        if key in seen or item["ResourceType"] != p.TYPES.get(key):
            raise ValueError
        seen.add(key)
        if key == "ReleaseStop":
            if physical != policy or item["ResourceStatus"] not in {"CREATE_COMPLETE", "DELETE_FAILED"}:
                raise ValueError
        elif (key not in roles or physical not in (None, "", roles[key].rsplit("/", 1)[-1])
              or item["ResourceStatus"] not in {"CREATE_FAILED", "DELETE_FAILED", "DELETE_COMPLETE"}):
            raise ValueError
    if seen != {"ReleaseStop", *RETAIN} or any(
            item["ResourceStatus"] != "DELETE_FAILED" for item in resources
            if item["LogicalResourceId"] in RETAIN):
        raise ValueError
    mark("PRIOR_ATTEMPT")
    verify_prior_attempt(get("cloudformation", "describe-stack-events", "--stack-name", stack,
                             "--no-paginate"), stack)
    mark("ABSENT_ROLES")
    for arn in roles.values():
        result = invoke("iam", "get-role", "--role-name", arn.rsplit("/", 1)[-1])
        if not missing(result, "NoSuchEntity"):
            error, _ = service_error(result)
            signal = ("PRESENT" if result.returncode == 0 else "DENIED" if error in {"AccessDenied", "AccessDeniedException", "UnauthorizedOperation"} else "UNPROVEN")
            mark("ABSENT_ROLE_" + signal)
            raise ValueError
    mark("UNUSED_POLICY")
    meta = get("iam", "get-policy", "--policy-arn", policy)["Policy"]
    if (meta["Arn"] != policy or type(meta["AttachmentCount"]) is not int or meta["AttachmentCount"] != 0
            or type(meta.get("PermissionsBoundaryUsageCount")) is not int
            or meta["PermissionsBoundaryUsageCount"] != 0):
        raise ValueError
    for usage in ("PermissionsPolicy", "PermissionsBoundary"):
        links = get("iam", "list-entities-for-policy", "--policy-arn", policy,
                    "--policy-usage-filter", usage, "--no-paginate")
        if (links.get("NextToken") or links.get("Marker") or links.get("IsTruncated") is not False
                or any(links[k] != [] for k in ("PolicyRoles", "PolicyGroups", "PolicyUsers"))):
            raise ValueError
    versions = get("iam", "list-policy-versions", "--policy-arn", policy, "--no-paginate")
    if versions.get("NextToken") or versions.get("IsTruncated") or len(versions["Versions"]) != 1:
        raise ValueError
    version, = versions["Versions"]
    if (version["IsDefaultVersion"] is not True or version["VersionId"] != meta["DefaultVersionId"]
            or version["VersionId"] != "v1"):
        raise ValueError
    doc = get("iam", "get-policy-version", "--policy-arn", policy, "--version-id", "v1")["PolicyVersion"]
    expected = a.resolve(body["Resources"]["ReleaseStop"]["Properties"]["PolicyDocument"], account)
    if (doc["IsDefaultVersion"] is not True or doc["VersionId"] != "v1"
            or not a.equivalent(doc["Document"], expected)):
        raise ValueError
    return stack, policy, meta["PolicyId"]



def verify_prior_attempt(response, stack):
    events = response["StackEvents"]
    if (not events or response.get("NextToken") or events[0].get("StackId") != stack
            or events[0].get("ClientRequestToken") != TOKEN
            or events[0].get("ResourceType") != "AWS::CloudFormation::Stack"
            or events[0].get("LogicalResourceId") != p.STACK
            or events[0].get("PhysicalResourceId") != stack
            or events[0].get("ResourceStatus") != "DELETE_FAILED"):
        raise ValueError
    failed = set()
    for event in events:
        if event.get("StackId") != stack or event.get("ClientRequestToken") == RETRY_TOKEN:
            raise ValueError
        if event.get("ClientRequestToken") != TOKEN or event.get("ResourceStatus") != "DELETE_FAILED":
            continue
        name = event.get("LogicalResourceId")
        if name == p.STACK and event is events[0]:
            continue
        if (name not in RETAIN or name in failed or event.get("ResourceType") != p.TYPES[name]
                or a.reason_code(event.get("ResourceStatusReason")) != "DENIED_DETACH_ROLE_POLICY"):
            raise ValueError
        failed.add(name)
    if failed != set(RETAIN):
        raise ValueError


def diagnosis(invoke, account, mark=lambda _: None):
    stack = read_failed_stack(invoke, account, CHECK, mark=mark)
    signals = []

    def inspect(verb, *args):
        result = invoke("cloudformation", verb, "--stack-name", stack, *args)
        if result.returncode:
            code, _ = service_error(result)
            return ("DENIED" if code in {"AccessDenied", "AccessDeniedException", "UnauthorizedOperation"}
                    else "ERROR"), None
        try:
            return "OK", p.strict_json(result.stdout)
        except (ValueError, TypeError):
            return "BAD_RESPONSE", None

    result, doc = inspect("get-template", "--template-stage", "Original")
    if result == "OK":
        try:
            obj = doc["TemplateBody"]
            kind = "STRING" if isinstance(obj, str) else "OBJECT" if isinstance(obj, dict) else "OTHER"
            obj = p.strict_json(obj) if isinstance(obj, str) else obj
            expected = a.template()
            old = json.loads(json.dumps(expected))
            del old["Resources"]["ReleaseStop"]["Properties"]["ManagedPolicyName"]
            match = "V2" if obj == expected else "V1" if obj == old else "MISMATCH"
            result = f"{kind}_{match}"
        except (ValueError, KeyError, TypeError):
            result = "BAD_TEMPLATE"
    signals.append("CLEANUP_DIAG_TEMPLATE_" + result)
    result, response = inspect("list-change-sets", "--no-paginate")
    if result == "OK":
        summaries = response.get("Summaries") if isinstance(response, dict) else None
        if not isinstance(summaries, list):
            result = "BAD_RESPONSE"
        elif response.get("NextToken"):
            result = "PAGINATED"
        elif summaries == []:
            result = "EMPTY"
        elif (len(summaries) == 1 and isinstance(summaries[0], dict)
              and summaries[0].get("ChangeSetName") == p.CHANGE
              and summaries[0].get("StackId") == stack):
            state = summaries[0].get("ExecutionStatus")
            if state not in {"AVAILABLE", "EXECUTE_IN_PROGRESS", "EXECUTE_COMPLETE", "EXECUTE_FAILED",
                             "UNAVAILABLE", "OBSOLETE"}:
                state = "UNRECOGNIZED"
            result = "V2_" + state
        else:
            result = "OTHER_ENTRIES"
    signals.append("CLEANUP_DIAG_CANDIDATES_" + result)
    return signals


def request(invoke, account, stack, policy_id, checked_at, now=time.time, mark=lambda _: None):
    if not 0 <= now() - checked_at <= 120:
        raise ValueError
    confirmed_stack, _, current_id = check(invoke, account, DELETE, stack, mark)
    if confirmed_stack != stack or current_id != policy_id or not 0 <= now() - checked_at <= 120:
        raise ValueError
    mark("DELETE_REQUEST")
    result = invoke("cloudformation", "delete-stack", "--stack-name", stack,
                    "--deletion-mode", "STANDARD", "--retain-resources", *RETAIN,
                    "--client-request-token", RETRY_TOKEN)
    if result.returncode:
        raise ValueError
    return "STOPPED_CLEANUP_REQUESTED"


def read_after(invoke, account, stack, sleep=time.sleep, mark=lambda _: None):
    caller(invoke, account, CHECK)
    roles, policy = a.iam_targets(account, a.template())
    for _ in range(25):
        result = invoke("cloudformation", "describe-stacks", "--stack-name", stack)
        code, message = service_error(result)
        vanished = code == "ValidationError" and message.startswith("Stack with id ") and message.endswith(" does not exist")
        if not vanished:
            if result.returncode:
                raise ValueError
            rows = p.strict_json(result.stdout)["Stacks"]
            if len(rows) != 1 or rows[0]["StackId"] != stack:
                raise ValueError
            state = rows[0]["StackStatus"]
            if state in {"DELETE_FAILED", "DELETE_IN_PROGRESS"}:
                sleep(4)
                continue
            if state != "DELETE_COMPLETE":
                return "HOLD_STOPPED_CLEANUP_STACK_NOT_DELETED"
        mark("RESIDUAL_READBACK")
        if missing(invoke("iam", "get-policy", "--policy-arn", policy), "NoSuchEntity") and all(
                missing(invoke("iam", "get-role", "--role-name", arn.rsplit("/", 1)[-1]), "NoSuchEntity")
                for arn in roles.values()):
            return "STOPPED_CLEANUP_CONFIRMED"
        sleep(4)
    return "HOLD_STOPPED_CLEANUP_READBACK_PENDING"


def inspect_after(invoke, account, mark=lambda _: None):
    caller(invoke, account, CHECK)
    mark("AFTER_STACK")
    root = a.cf_arn(account) + "stack/" + p.STACK + "/"
    get = lambda svc, op, *args: p.get_json(invoke, svc, op, *args)
    response = invoke("cloudformation", "describe-stacks", "--stack-name", p.STACK)
    signals = []
    if response.returncode:
        code, message = service_error(response)
        if code != "ValidationError" or not message.startswith("Stack with id ") or not message.endswith(" does not exist"):
            raise ValueError
        signals.append("CLEANUP_AFTER_STACK_ABSENT")
    else:
        row, = p.strict_json(response.stdout)["Stacks"]
        stack = row["StackId"]
        if (not p.arn_matches(stack, root) or row["StackName"] != p.STACK
                or not a.window_ok(p.OLD, row["CreationTime"]) or row.get("ParentId")
                or row.get("RootId") not in (None, stack) or row.get("RoleARN")):
            raise ValueError
        state = row["StackStatus"]
        if state not in {"DELETE_IN_PROGRESS", "DELETE_FAILED", "DELETE_COMPLETE", "ROLLBACK_FAILED"}:
            raise ValueError
        signals.append("CLEANUP_AFTER_STACK_" + state)
        mark("AFTER_EVENTS")
        events = get("cloudformation", "describe-stack-events", "--stack-name", stack,
                     "--max-items", "50")
        usable = [e for e in events["StackEvents"] if e.get("ClientRequestToken") == TOKEN]
        for event in usable:
            if event.get("StackId") != stack:
                raise ValueError
            name = event.get("LogicalResourceId")
            if name in p.TYPES and event.get("ResourceType") == p.TYPES[name] and event.get("ResourceStatus") == "DELETE_FAILED":
                signals.append("CLEANUP_AFTER_" + name.upper() + "_" + a.reason_code(event.get("ResourceStatusReason")))
        if not usable:
            signals.append("CLEANUP_AFTER_DELETE_EVENTS_UNBOUND")
    mark("AFTER_IAM")
    roles, policy = a.iam_targets(account, a.template())
    for name, args in [(k, ("get-role", "--role-name", arn.rsplit("/", 1)[-1])) for k, arn in roles.items()] + [
            ("ReleaseStop", ("get-policy", "--policy-arn", policy))]:
        v = invoke("iam", *args)
        state = "ABSENT" if missing(v, "NoSuchEntity") else "PRESENT" if v.returncode == 0 else "UNPROVEN"
        signals.append("CLEANUP_AFTER_" + name.upper() + "_" + state)
    return sorted(set(signals))


def main():
    phase, = sys.argv[1:]
    account = os.environ.get("EXPECTED_ACCOUNT", "")
    stage = "BIND"

    def mark(value):
        nonlocal stage
        stage = value

    def invoke(service, verb, *args):
        allowed = {"sts": {"get-caller-identity"},
                   "cloudformation": {"describe-stacks", "get-template", "list-stack-resources",
                                      "list-change-sets", "describe-stack-events", "delete-stack"},
                   "iam": {"get-role", "get-policy", "get-policy-version", "list-policy-versions",
                           "list-entities-for-policy"}}
        if verb not in allowed.get(service, ()) or (verb == "delete-stack" and phase != "remove"):
            raise ValueError
        return subprocess.run(["aws", "--no-cli-pager", "--no-cli-auto-prompt", "--region", p.REGION,
                               "--output", "json", "--cli-error-format", "json", service, verb, *args], capture_output=True, text=True,
                              timeout=12, env={**os.environ, "AWS_MAX_ATTEMPTS": "1"})

    def output(**values):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as handle:
            for key, value in values.items():
                if "\n" in str(value) or "\r" in str(value):
                    raise ValueError
                handle.write(f"{key}={value}\n")

    try:
        root = a.cf_arn(account) + "stack/" + p.STACK + "/"
        if phase == "policy":
            output(policy=scoped(account, root + "*"))
            return
        if phase == "diagnose":
            print("\n".join(diagnosis(invoke, account, mark)))
            return
        if phase == "inspect-after":
            print("\n".join(inspect_after(invoke, account, mark)))
            return
        if phase == "check":
            check(invoke, account, CHECK, mark=mark)
            print("STOPPED_CLEANUP_RETAIN_ABSENT_READ_GUARDS_PASSED")
            return
        if phase == "bind":
            stack, _, identity = check(invoke, account, CHECK, mark=mark)
            print(f"::add-mask::{stack}\n::add-mask::{identity}")
            output(stack=stack, policy_id=identity, checked_at=int(time.time()), policy=scoped(account, stack, True))
            print("STOPPED_CLEANUP_GUARD_PASSED")
            return
        stack = os.environ["BOUND_STACK"]
        if not p.arn_matches(stack, root):
            raise ValueError
        if phase == "remove":
            print(request(invoke, account, stack, os.environ["BOUND_POLICY_ID"],
                          int(os.environ["BOUND_CHECKED_AT"]), mark=mark))
            return
        if phase == "readback":
            status = read_after(invoke, account, stack, mark=mark)
            print(status)
            sys.exit(0 if status == "STOPPED_CLEANUP_CONFIRMED" else 1)
        raise ValueError
    except (KeyError, ValueError, OSError, IndexError, TypeError, AttributeError, subprocess.TimeoutExpired):
        sys.exit(PREFIX + stage)


if __name__ == "__main__":
    main()
