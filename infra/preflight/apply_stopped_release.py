"""Apply only the owner-reviewed stopped v2 change set, once, after a fresh recheck."""
from datetime import datetime
import copy
import hashlib
import json
import os
import re
import subprocess
import sys
import time

import stopped_release_preview as p

INSPECT = "ipad-game-stopped-inspect"
APPLY = "ipad-game-stopped-apply"
WINDOWS = {p.OLD: ("2026-12-22T14:20:30Z", "2026-12-22T14:20:51Z"),  # run 51080614038
           p.CHANGE: ("2026-12-22T14:44:12Z", "2026-12-22T14:44:36Z")}  # run 51085913767
READ = ["cloudformation:" + op for op in ("ListChangeSets", "DescribeChangeSet", "GetTemplate",
                                          "ListStackResources", "DescribeStacks")]
ROLE_READ = ["iam:" + op for op in ("GetRole", "ListAttachedRolePolicies", "ListRolePolicies", "GetRolePolicy")]
POLICY_READ = ["iam:" + op for op in ("GetPolicy", "GetPolicyVersion", "ListEntitiesForPolicy")]
FAS = {"StringEquals": {"aws:CalledViaLast": "cloudformation.amazonaws.com"}}

def cf_arn(account):
    if not re.fullmatch(r"[0-9]{12}", account):
        raise ValueError
    return f"arn:aws:cloudformation:{p.REGION}:{account}:"

def template():
    data = p.SOURCE.read_bytes()
    if hashlib.sha256(data).hexdigest() != p.DIGEST:
        raise ValueError
    body = p.strict_json(data)
    if body["Parameters"]["ReleaseLatch"]["Default"] != "stopped":
        raise ValueError
    return body

def iam_targets(account, body):
    cf_arn(account)
    resources = body["Resources"]
    role_path = "/ipad-game/release/"
    roles = {"StaticPublisher": "ipad-game-static-publisher", "RuntimeIngest": "ipad-game-runtime-ingest"}
    policy_name = "ipad-game-release-latch-tokyo-v1"
    prefix = f"arn:aws:iam::{account}:"
    for key, name in roles.items():
        item = resources[key]["Properties"]
        if item["Path"] != role_path or item["RoleName"] != name:
            raise ValueError
    stop = resources["ReleaseStop"]["Properties"]
    if stop["Path"] != "/ipad-game/budget/" or stop["ManagedPolicyName"] != policy_name:
        raise ValueError
    return {key: prefix + "role" + role_path + name for key, name in roles.items()}, (
        prefix + "policy/ipad-game/budget/" + policy_name)

def policy_for(account, stack_id, body, *, execute):
    prefix = cf_arn(account) + "stack/" + p.STACK + "/"
    if execute and not p.arn_matches(stack_id, prefix):
        raise ValueError
    if not execute and stack_id != prefix + "*":
        raise ValueError
    roles, stop = iam_targets(account, body)
    role_arns = list(roles.values())
    def allow(actions, resources, cond=None):
        return {"Effect": "Allow", "Action": actions, "Resource": resources,
                **({"Condition": cond} if cond else {})}
    out = [allow(READ, stack_id), allow(ROLE_READ + POLICY_READ, role_arns + [stop])]
    if not execute:
        # GetRole takes a name, not a path. For a missing role, allow AWS to
        # authorize its pathless name without permitting reads of other roles.
        out.append(allow("cloudformation:DescribeStackEvents", stack_id))
        out.append(allow("iam:GetRole", [a.split(":role/", 1)[0] + ":role/" + a.rsplit("/", 1)[-1]
                                         for a in role_arns]))
        out.append(allow(["cloudformation:ListStacks", "cloudtrail:LookupEvents"], "*",
                         {"StringEquals": {"aws:RequestedRegion": p.REGION}}))
    if execute:
        out += [
            allow("cloudformation:ExecuteChangeSet", stack_id,
                  {"StringEquals": {"cloudformation:ChangeSetName": p.CHANGE}}),
            allow(["iam:CreateRole", "iam:PutRolePolicy", "iam:TagRole",
                   "iam:DeleteRole", "iam:DeleteRolePolicy", "iam:CreatePolicy",
                   "iam:DeletePolicy", "iam:ListPolicyVersions"], role_arns + [stop], FAS),
            allow(["iam:AttachRolePolicy", "iam:DetachRolePolicy"], role_arns,
                  {**FAS, "ArnEquals": {"iam:PolicyARN": stop}}),
        ]
    result = json.dumps({"Version": "2012-10-17", "Statement": out}, separators=(",", ":"))
    if len(result) > 2048:
        raise ValueError
    return result

def window_ok(name, ts):
    try:
        value = datetime.fromisoformat(ts)
        low, high = map(datetime.fromisoformat, WINDOWS[name])
        return low <= value <= high
    except (TypeError, ValueError):
        return False

def candidate(invoke, account, current, old, session, bound_stack=None, mark=lambda _stage: None):
    mark("STACK_INVENTORY")
    stack, candidates = p.review_placeholder(invoke, account, {p.OLD, p.CHANGE}, session=session, bound_stack=bound_stack)
    if not stack:
        raise ValueError
    for name, body in ((p.OLD, old), (p.CHANGE, current)):
        mark("V1_CANDIDATE" if name == p.OLD else "V2_CANDIDATE")
        if not p.read_candidate(invoke, stack, candidates[name], name, body, 1, time.sleep,
                                in_window=lambda ts: window_ok(name, ts)):
            raise ValueError
    return stack, candidates

def absence(invoke, arn_map, stop):
    reads = [("get-role", "--role-name", arn.rsplit("/", 1)[1]) for arn in arn_map.values()]
    reads += [("get-policy", "--policy-arn", stop)]
    for args in reads:
        response = invoke("iam", *args)
        if response.returncode == 0 or not re.search(r"\(NoSuchEntity\)", response.stderr):
            return False
    return True

def audit_binding(invoke, account, stack, ids, mark=lambda _stage: None, findings=None):
    """Use AWS audit history to bind exact IDs created by the approved preview runs."""
    actor = f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/{p.SESSION}"
    ok = True
    for name, digest in ((p.OLD, p.OLD_DIGEST), (p.CHANGE, p.DIGEST)):
        suffix = "V1" if name == p.OLD else "V2"
        phase = "AUDIT_" + suffix
        mark(phase + "_LOOKUP")
        data = p.get_json(invoke, "cloudtrail", "lookup-events", "--lookup-attributes",
                          "AttributeKey=EventName,AttributeValue=CreateChangeSet",
                          "--start-time", WINDOWS[name][0], "--end-time", WINDOWS[name][1],
                          "--max-items", "25")
        if data.get("NextToken") or not isinstance(data["Events"], list):
            return False
        matches = []
        attempts = 0
        seen = []
        shapes = {}
        anchored_field_failures = []
        for row in data["Events"]:
            e = p.strict_json(row["CloudTrailEvent"])
            rq = e.get("requestParameters") or {}
            result = e.get("responseElements") or {}
            # CloudTrail omitted this field for both actual review runs.
            # discover() has independently established the same root is
            # REVIEW_IN_PROGRESS (no resources) and both stopped change sets
            # match the pinned templates and were created by our explicit
            # CREATE-only workflow. Missing type here does not replace any of
            # that proof, or the exact event token and returned full IDs.
            types = [rq[k] for k in ("changeSetType", "ChangeSetType") if k in rq]
            # The real audit responses include the full change-set ID but
            # omit StackId. DescribeChangeSet independently binds that exact
            # change-set ID to the same exact stack ID before this comparison;
            # any explicit audited stack ID must still match it.
            recorded_stacks = [result[k] for k in ("stackId", "StackId") if k in result]
            recorded_candidates = [result[k] for k in ("id", "Id") if k in result]
            checks = [
                ("SOURCE", e.get("eventSource") == "cloudformation.amazonaws.com"
                           and e.get("eventName") == "CreateChangeSet"),
                ("REGION_ACCOUNT", e.get("awsRegion") == p.REGION and e.get("recipientAccountId") == account),
                ("TIME", window_ok(name, e.get("eventTime"))),
                ("NAME", rq.get("changeSetName") == name),
                ("STACK", rq.get("stackName") == p.STACK),
                ("TYPE", all(t == "CREATE" for t in types)),
                ("TOKEN", rq.get("clientToken") == "stopped-" + digest[:32]),
                ("ACTOR", (e.get("userIdentity") or {}).get("arn") == actor),
                ("RESULT", not e.get("errorCode") and not e.get("errorMessage")),
                ("RETURNED_STACK_ID", all(v == stack for v in recorded_stacks)),
                ("RETURNED_CANDIDATE_ID", bool(recorded_candidates) and all(v == ids[name] for v in recorded_candidates)),
            ]
            if all(v for _, v in checks[:8]):
                attempts += 1
            stage = next((k for k, v in checks if not v), "EXACT")
            seen.append(stage)
            hints = {
                "NAME": "PASCAL_CASE" if "ChangeSetName" in rq else "MISSING" if "changeSetName" not in rq else "DIFFERENT",
                "STACK": "STORED_AS_ARN" if rq.get("stackName") == stack else "PASCAL_CASE" if "StackName" in rq
                         else "MISSING" if "stackName" not in rq else "DIFFERENT",
                "TYPE": "PASCAL_CASE" if "ChangeSetType" in rq else "MISSING" if "changeSetType" not in rq else "DIFFERENT",
                "TOKEN": "PASCAL_CASE" if "ClientToken" in rq else "MISSING" if "clientToken" not in rq else "DIFFERENT",
                "ACTOR": "MISSING" if not (e.get("userIdentity") or {}).get("arn") else "DIFFERENT",
                "RETURNED_STACK_ID": "MISSING" if not any(k in result for k in ("stackId","StackId")) else "DIFFERENT",
                "RETURNED_CANDIDATE_ID": "CHANGE_SET_ID_KEY" if any(k in result for k in ("changeSetId","ChangeSetId"))
                    else "MISSING" if not any(k in result for k in ("id", "Id")) else "DIFFERENT"
            }
            if stage in hints:
                shapes.setdefault(stage, set()).add(hints[stage])
            if stage == "EXACT":
                matches.append(True)
            if all(v for _, v in checks[:4]):
                anchored_field_failures.append([(k, hints.get(k, "DIFFERENT")) for k,v in checks[4:] if not v])
        if matches == [True] and attempts == 1:
            state = phase + "_EXACT_MATCH"
        else:
            ok = False
            ordered = ["SOURCE", "REGION_ACCOUNT", "TIME", "NAME", "STACK", "TYPE", "TOKEN",
                       "ACTOR", "RESULT", "RETURNED_STACK_ID", "RETURNED_CANDIDATE_ID", "EXACT"]
            stage = max(seen, key=ordered.index) if seen else None
            states = shapes.get(stage, set())
            tail = "_" + next(iter(states)) if len(states) == 1 else "_AMBIGUOUS_SHAPE" if states else ""
            state = (phase + "_DUPLICATE_EXACT" if matches else phase + "_NO_EVENT" if not seen
                     else phase + "_FIELD_" + stage + tail)
        mark(state)
        if findings is not None:
            findings.append(state)
            if len(anchored_field_failures) == 1:
                findings.extend(phase + "_ADDITIONAL_" + key + "_" + hint
                                for key,hint in anchored_field_failures[0]
                                if "_FIELD_" + key + ("_" + hint if key != "RESULT" else "") not in state)
        elif not ok:
            return False
    return ok


def discover(invoke, account, mark=lambda _stage: None, findings=None):
    mark("TEMPLATE")
    body = template()
    previous = copy.deepcopy(body)
    del previous["Resources"]["ReleaseStop"]["Properties"]["ManagedPolicyName"]
    if hashlib.sha256((json.dumps(previous, indent=2) + "\n").encode()).hexdigest() != p.OLD_DIGEST:
        raise ValueError
    stack, candidates = candidate(invoke, account, body, previous, INSPECT, mark=mark)
    roles, stop = iam_targets(account, body)
    mark("IAM_ABSENCE")
    if not absence(invoke, roles, stop) or not audit_binding(invoke, account, stack, candidates, mark=mark, findings=findings):
        raise ValueError
    mark("APPLY_POLICY")
    return stack, candidates, policy_for(account, stack, body, execute=True)

def resolve(value, account):
    if isinstance(value, dict):
        if set(value) == {"Ref"} and value["Ref"] == "AWS::AccountId":
            return account
        if set(value) == {"Fn::Sub"}:
            return value["Fn::Sub"].replace("${AWS::Partition}", "aws").replace("${AWS::AccountId}", account)
        return {k: resolve(v, account) for k, v in value.items()}
    return [resolve(v, account) for v in value] if isinstance(value, list) else value

def equivalent(actual, expected):
    """IAM can represent one-element actions and resources as scalars."""
    if isinstance(expected, list) and len(expected) == 1 and not isinstance(actual, list):
        return equivalent(actual, expected[0])
    if isinstance(expected, list) and isinstance(actual, list):
        return len(actual) == len(expected) and all(equivalent(a, b) for a, b in zip(actual, expected))
    if isinstance(expected, dict) and isinstance(actual, dict):
        return actual.keys() == expected.keys() and all(equivalent(actual[k], v) for k, v in expected.items())
    return actual == expected

def stopped_readback(invoke, account, body, stack_id):
    roles, stop = iam_targets(account, body)
    resources = p.get_json(invoke, "cloudformation", "list-stack-resources", "--stack-name", stack_id,
                           "--max-items", "4")
    rows = resources["StackResourceSummaries"]
    if (resources.get("NextToken") or len(rows) != 3 or
        {r["LogicalResourceId"]: (r["ResourceType"], r["ResourceStatus"]) for r in rows}
            != {k: (t, "CREATE_COMPLETE") for k, t in p.TYPES.items()}):
        return False
    meta = p.get_json(invoke, "iam", "get-policy", "--policy-arn", stop)["Policy"]
    if meta["Arn"] != stop or meta["AttachmentCount"] != 2:
        return False
    version = p.get_json(invoke, "iam", "get-policy-version", "--policy-arn", stop,
                         "--version-id", meta["DefaultVersionId"])["PolicyVersion"]
    stop_doc = resolve(body["Resources"]["ReleaseStop"]["Properties"]["PolicyDocument"], account)
    if not version["IsDefaultVersion"] or not equivalent(version["Document"], stop_doc):
        return False
    for key, arn in roles.items():
        expected = body["Resources"][key]["Properties"]
        name = expected["RoleName"]
        role = p.get_json(invoke, "iam", "get-role", "--role-name", name)["Role"]
        if (role["Arn"] != arn or role["MaxSessionDuration"] != 3600
                or not equivalent(role["AssumeRolePolicyDocument"], resolve(expected["AssumeRolePolicyDocument"], account))):
            return False
        attached = p.get_json(invoke, "iam", "list-attached-role-policies", "--role-name", name, "--max-items", "2")
        names = p.get_json(invoke, "iam", "list-role-policies", "--role-name", name, "--max-items", "2")
        policy_name = expected["Policies"][0]["PolicyName"]
        if (attached.get("NextToken") or names.get("NextToken")
                or [q["PolicyArn"] for q in attached["AttachedPolicies"]] != [stop]
                or names["PolicyNames"] != [policy_name]):
            return False
        inline = p.get_json(invoke, "iam", "get-role-policy", "--role-name", name, "--policy-name", policy_name)
        if not equivalent(inline["PolicyDocument"], resolve(expected["Policies"][0]["PolicyDocument"], account)):
            return False
    return True

def old_preview_retired(invoke, stack_id, new_id):
    reply = p.get_json(invoke, "cloudformation", "list-change-sets", "--stack-name", stack_id,
                       "--max-items", "2")
    rows = reply["Summaries"]
    return (not reply.get("NextToken") and isinstance(rows, list) and len(rows) <= 1
            and all(v["ChangeSetId"] == new_id and v["StackId"] == stack_id
                    and v["ChangeSetName"] == p.CHANGE for v in rows))

def apply(invoke, account, expected_stack, expected_old, expected_new, sleep=time.sleep,
          *, checked_at, now=time.time):
    def fresh():
        return bool(re.fullmatch(r"[0-9]{10}", checked_at)) and 0 <= now() - int(checked_at) <= 120
    if not fresh():
        return "HOLD_IAM_ABSENCE_NOT_FRESH"
    body = template()
    previous = copy.deepcopy(body)
    del previous["Resources"]["ReleaseStop"]["Properties"]["ManagedPolicyName"]
    stack, ids = candidate(invoke, account, body, previous, APPLY, expected_stack)
    if (stack, ids[p.OLD], ids[p.CHANGE]) != (expected_stack, expected_old, expected_new):
        return "HOLD_BINDING_CHANGED"
    # The same job checks both names and the policy in the inspection session.
    # CREATE cannot adopt an existing named IAM resource; never import or update.
    if not fresh():
        return "HOLD_IAM_ABSENCE_NOT_FRESH"
    result = invoke("cloudformation", "execute-change-set", "--stack-name", stack,
                    "--change-set-name", ids[p.CHANGE], "--client-request-token",
                    "stopped-apply-" + hashlib.sha256(ids[p.CHANGE].encode()).hexdigest()[:32])
    if result.returncode:
        return "HOLD_APPLY_RESULT_UNKNOWN"
    for _ in range(40):
        state = p.get_json(invoke, "cloudformation", "describe-stacks", "--stack-name", stack)["Stacks"]
        if len(state) != 1 or state[0]["StackId"] != stack or state[0].get("RoleARN"):
            return "HOLD_APPLIED_READBACK"
        status = state[0]["StackStatus"]
        if status in ("CREATE_IN_PROGRESS", "REVIEW_IN_PROGRESS"):
            sleep(6)
            continue
        if status != "CREATE_COMPLETE":
            return "HOLD_APPLY_NOT_COMPLETE"
        for _ in range(4):
            if stopped_readback(invoke, account, body, stack) and old_preview_retired(invoke, stack, ids[p.CHANGE]):
                return "STOPPED_BOOTSTRAP_CREATED_AND_VERIFIED"
            sleep(4)
        return "HOLD_APPLIED_READBACK"
    return "HOLD_APPLY_PENDING"

STACK_STATES = {"REVIEW_IN_PROGRESS", "CREATE_IN_PROGRESS", "CREATE_COMPLETE",
                "CREATE_FAILED", "ROLLBACK_IN_PROGRESS", "ROLLBACK_FAILED", "ROLLBACK_COMPLETE"}

def reason_code(reason):
    r = reason.lower() if isinstance(reason, str) else ""
    patterns = [("DENIED", r"accessdenied|access denied|not authorized|authorization|forbidden"),
                ("NAME_CONFLICT", r"already exists|name conflict"),
                ("QUOTA", r"quota|service limit|limit exceeded"), ("THROTTLED", r"throttl")]
    category = next((code for code, pat in patterns if re.search(pat, r)), "OTHER")
    action_names = ("CreateRole", "PutRolePolicy", "AttachRolePolicy", "TagRole", "CreatePolicy",
                    "GetRole", "GetPolicy", "GetRolePolicy", "DeletePolicy", "DeleteRole",
                    "GetPolicyVersion", "ListPolicyVersions", "DeletePolicyVersion",
                    "ListEntitiesForPolicy", "ListAttachedRolePolicies", "ListRolePolicies",
                    "DetachRolePolicy", "DeleteRolePolicy", "UntagRole")
    actions = [a for a in action_names if re.search(r"\biam:" + a.lower() + r"\b", r)]
    if category == "DENIED" and len(actions) == 1:
        return category + "_" + re.sub(r"(?<=[a-z])(?=[A-Z])", "_", actions[0]).upper()
    return category

def readback_after_failed_apply(invoke, account):
    arn = cf_arn(account)
    identity = p.get_json(invoke, "sts", "get-caller-identity")
    if (identity["Account"] != account
            or identity["Arn"] != f"arn:aws:sts::{account}:assumed-role/ipad-game-github-developer/{INSPECT}"):
        raise ValueError
    query = f"StackSummaries[?StackName=='{p.STACK}' && StackStatus!='DELETE_COMPLETE'].[StackId,StackStatus]"
    rows = p.get_json(invoke, "cloudformation", "list-stacks", "--query", query)
    if not isinstance(rows, list) or len(rows) != 1 or len(rows[0]) != 2:
        raise ValueError
    stack, status = rows[0]
    if not p.arn_matches(stack, arn + "stack/" + p.STACK + "/") or status not in STACK_STATES:
        raise ValueError
    events = p.get_json(invoke, "cloudformation", "describe-stack-events", "--stack-name", stack, "--max-items", "50")
    records = events["StackEvents"]
    if not isinstance(records, list) or any(e.get("StackId") != stack for e in records):
        raise ValueError
    outcome = ["READBACK_STACK_" + status]
    if events.get("NextToken"):
        outcome.append("READBACK_EVENTS_TRUNCATED")
    for key in sorted(p.TYPES):
        failures = {(e["ResourceStatus"], reason_code(e.get("ResourceStatusReason"))) for e in records
                    if e.get("LogicalResourceId") == key and e.get("ResourceType") == p.TYPES[key]
                    and e.get("ResourceStatus") in ("CREATE_FAILED", "DELETE_FAILED")}
        outcome.extend("READBACK_" + key.upper() + "_" + status + "_" + why
                       for status, why in sorted(failures))
    roles, stop = iam_targets(account, template())
    checks = [(k, ("get-role", "--role-name", v.rsplit("/", 1)[1])) for k,v in roles.items()]
    checks.append(("ReleaseStop", ("get-policy", "--policy-arn", stop)))
    for name, args in checks:
        r = invoke("iam", *args)
        if r.returncode == 0:
            value = "PRESENT"
            if name == "ReleaseStop":
                policy = p.strict_json(r.stdout)["Policy"]
                if policy["Arn"] != stop:
                    raise ValueError
                entities = p.get_json(invoke, "iam", "list-entities-for-policy", "--policy-arn", stop,
                                       "--max-items", "2")
                lists = [entities[k] for k in ("PolicyGroups", "PolicyUsers", "PolicyRoles")]
                if not all(isinstance(item, list) for item in lists):
                    raise ValueError
                observed = "UNKNOWN" if entities.get("NextToken") or entities.get("IsTruncated") else (
                    "NONE" if all(not x for x in lists) and policy["AttachmentCount"] == 0
                    else "PRESENT")
                outcome.append("READBACK_RELEASESTOP_ATTACHMENTS_" + observed)
        elif re.search(r"\(NoSuchEntity\)", r.stderr):
            value = "ABSENT"
        else:
            value = "UNPROVEN"
        outcome.append("READBACK_" + name.upper() + "_" + value)
    return outcome



SAFE = {"sts": {"get-caller-identity"}, "cloudtrail": {"lookup-events"},
        "cloudformation": {"list-stacks", "list-change-sets", "list-stack-resources", "describe-change-set",
                           "get-template", "describe-stacks", "describe-stack-events", "execute-change-set"},
        "iam": {"get-role", "get-policy", "get-policy-version", "list-role-policies",
                "list-attached-role-policies", "get-role-policy", "list-entities-for-policy"}}

def diagnose(invoke, account):
    stage = "IDENTITY"
    last_operation = None
    reason = None

    def mark(value):
        nonlocal stage, last_operation, reason
        stage, last_operation, reason = value, None, None

    def observe(service, operation, *args):
        nonlocal last_operation, reason
        last_operation = operation.upper().replace("-", "_")
        if operation == "execute-change-set":
            raise ValueError
        try:
            result = invoke(service, operation, *args)
        except subprocess.TimeoutExpired:
            reason = "TIMEOUT"
            raise
        if result.returncode and not (stage == "IAM_ABSENCE" and "(NoSuchEntity)" in result.stderr):
            reason = "DENIED" if re.search(r"\((?:AccessDenied|AccessDeniedException|UnauthorizedOperation)\)", result.stderr) else "CLI_ERROR"
        return result

    findings = []
    try:
        discover(observe, account, mark=mark, findings=findings)
        for item in findings:
            print("DIAGNOSTIC_" + item)
        return "STOPPED_BOOTSTRAP_SCOPE_VERIFIED_READ_ONLY"
    except (KeyError, OSError, subprocess.TimeoutExpired, TypeError, ValueError, IndexError, AttributeError):
        for item in findings:
            print("DIAGNOSTIC_" + item)
        return "_".join(v for v in ("HOLD_DIAGNOSTIC", stage, last_operation, reason) if v)


def run():
    phase, = sys.argv[1:]
    account = os.getenv("EXPECTED_ACCOUNT", "")
    def invoke(service, operation, *args):
        if operation not in SAFE.get(service, ()) or operation == "execute-change-set" and phase != "apply":
            raise ValueError
        return subprocess.run(["aws", "--no-cli-pager", "--no-cli-auto-prompt", "--region", p.REGION,
                               "--output", "json", service, operation, *args], capture_output=True, text=True,
                              timeout=12, env={**os.environ, "AWS_MAX_ATTEMPTS": "1"})
    try:
        output = os.getenv("GITHUB_OUTPUT", "")
        if phase == "inspect-policy":
            value = policy_for(account, cf_arn(account) + "stack/" + p.STACK + "/*", template(), execute=False)
            with open(output, "a") as stream:
                stream.write("policy=" + value + "\n")
        elif phase == "bind":
            stack, ids, policy = discover(invoke, account)
            bindings = {"stack": stack, "old": ids[p.OLD], "new": ids[p.CHANGE], "policy": policy,
                        "checked_at": str(int(time.time()))}
            with open(output, "a") as stream:
                for k, v in bindings.items():
                    if k not in ("policy", "checked_at"):
                        print("::add-mask::" + v)
                    stream.write(f"{k}={v}\n")
            print("STOPPED_BOOTSTRAP_SCOPE_VERIFIED")
        elif phase == "diagnose":
            value = diagnose(invoke, account)
            print(value)
            return int(value.startswith("HOLD"))
        elif phase == "readback":
            for value in readback_after_failed_apply(invoke, account):
                print(value)
        elif phase == "apply":
            value = apply(invoke, account, *(os.getenv("BOUND_" + k, "") for k in ("STACK", "OLD", "NEW")),
                          checked_at=os.getenv("BOUND_CHECKED_AT", ""))
            print(value)
            return int(value.startswith("HOLD"))
        else:
            raise ValueError
        return 0
    except (KeyError, OSError, subprocess.TimeoutExpired, TypeError, ValueError, IndexError, AttributeError):
        print("HOLD_APPLY_PREFLIGHT_OR_READBACK")
        return 1

if __name__ == "__main__":
    raise SystemExit(run())
