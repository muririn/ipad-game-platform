"""Verify a budget-only CREATE preview offline; never authorize or execute it."""
import json
import re
import sys
from pathlib import Path

from monitor_only import BASELINE, RESOURCE_TYPES, project_monitor_only

STACK = "ipad-game-budget-guard"
MATCH = "MATCH_BUDGET_NOTIFICATION_PREVIEW_ONLY"
HOLD = "HOLD_BUDGET_NOTIFICATION_PREVIEW"
LIMIT = 256 * 1024
UUID = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"


def require(condition):
    if not condition:
        raise ValueError(HOLD)


def unique(pairs):
    obj = {}
    for key, value in pairs:
        require(key not in obj)
        obj[key] = value
    return obj


def decode(s):
    require(isinstance(s, (str, bytes)) and len(s) <= LIMIT)
    return json.loads(s, object_pairs_hook=unique, parse_constant=lambda _: require(False))


def check_preview(describe, get_template, stack, account, change_set_id):
    require(re.fullmatch(r"[0-9]{12}", account))
    prefix = f"arn:aws:cloudformation:ap-northeast-1:{account}:"
    require(re.fullmatch(re.escape(prefix) + r"changeSet/budget-monitor-[a-z0-9-]{1,48}/" + UUID, change_set_id))
    for payload in (describe, get_template, stack):
        require(type(payload) is dict and "NextToken" not in payload and "Error" not in payload)
    require(describe.get("ChangeSetId") == change_set_id
            and describe.get("ChangeSetName") == change_set_id.split("/")[1]
            and describe.get("StackName") == STACK
            and describe.get("Status") == "CREATE_COMPLETE"
            and describe.get("ExecutionStatus") == "AVAILABLE"
            and describe.get("IncludeNestedStacks", False) is False
            and (describe.get("ImportExistingResources") is None
                 or describe["ImportExistingResources"] is False)
            and describe.get("Capabilities", []) == []
            and all(not describe.get(key) for key in ("ParentChangeSetId", "RootChangeSetId")))
    stack_id = describe.get("StackId")
    require(isinstance(stack_id, str) and re.fullmatch(re.escape(prefix + "stack/" + STACK + "/") + UUID, stack_id))
    rows = stack.get("Stacks")
    require(type(rows) is list and len(rows) == 1)
    row = rows[0]
    require(row.get("StackId") == stack_id and row.get("StackName") == STACK
            and row.get("StackStatus") == "REVIEW_IN_PROGRESS")
    changes = describe.get("Changes")
    require(type(changes) is list and len(changes) == len(RESOURCE_TYPES))
    seen = set()
    for entry in changes:
        require(entry.get("Type") == "Resource" and entry.get("HookInvocationCount", 0) == 0)
        change = entry["ResourceChange"]
        name = change.get("LogicalResourceId")
        require(name in RESOURCE_TYPES and name not in seen
                and change.get("ResourceType") == RESOURCE_TYPES[name]
                and change.get("Action") == "Add"
                and change.get("Replacement") in (None, "False")
                and not change.get("PhysicalResourceId") and not change.get("ChangeSetId"))
        seen.add(name)
    require(seen == set(RESOURCE_TYPES))
    require("Original" in get_template.get("StagesAvailable", []))
    expected = project_monitor_only(decode(BASELINE.read_bytes()))
    # The CLI can emit the already-decoded JSON document. The enclosing
    # response was bounded and duplicate-checked by decode().
    body = get_template["TemplateBody"]
    parsed = body if type(body) is dict else decode(body)
    require(json.dumps(parsed, sort_keys=True) == json.dumps(expected, sort_keys=True))
    return MATCH


def read(path):
    with Path(path).open("rb") as stream:
        return decode(stream.read(LIMIT + 1))


def main():
    try:
        require(len(sys.argv) == 6)
        describe, template, stack, account, change_set = sys.argv[1:]
        print(check_preview(read(describe), read(template), read(stack), account, change_set))
    except (ValueError, OSError, TypeError, KeyError, AttributeError, RecursionError):
        print(HOLD)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
