import copy
import itertools
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from monitor_change_set import HOLD, MATCH, STACK, check_preview
from monitor_only import BASELINE, RESOURCE_TYPES, project_monitor_only

ACCOUNT = "123456789012"
PREFIX = f"arn:aws:cloudformation:ap-northeast-1:{ACCOUNT}:"
UUID = "01234567-0123-4567-89ab-0123456789ab"
NAME = "budget-monitor-17"
CHANGE = f"{PREFIX}changeSet/{NAME}/{UUID}"
STACK_ID = f"{PREFIX}stack/{STACK}/{UUID}"


def fixture():
    return (
        {"ChangeSetId": CHANGE, "ChangeSetName": NAME, "StackId": STACK_ID,
         "StackName": STACK, "Status": "CREATE_COMPLETE", "ExecutionStatus": "AVAILABLE",
         "Changes": [{"Type": "Resource", "ResourceChange":
                      {"LogicalResourceId": name, "ResourceType": kind, "Action": "Add"}}
                     for name, kind in RESOURCE_TYPES.items()]},
        {"StagesAvailable": ["Original", "Processed"],
         "TemplateBody": json.dumps(project_monitor_only(json.loads(BASELINE.read_bytes())))},
        {"Stacks": [{"StackId": STACK_ID, "StackName": STACK, "StackStatus": "REVIEW_IN_PROGRESS"}]},
    )


class Preview(unittest.TestCase):
    def test_all_orders(self):
        describe, template, stack = fixture()
        for order in itertools.permutations(describe["Changes"]):
            self.assertEqual(check_preview(dict(describe, Changes=list(order)), template, stack, ACCOUNT, CHANGE), MATCH)

    def test_live_cli_response_formats(self):
        for imported in (None, False):
            with self.subTest(imported=imported):
                describe, template, stack = fixture()
                describe["ImportExistingResources"] = imported
                describe["IncludeNestedStacks"] = False
                template["TemplateBody"] = json.loads(template["TemplateBody"])
                self.assertEqual(check_preview(describe, template, stack, ACCOUNT, CHANGE), MATCH)
                template["TemplateBody"]["Resources"]["MonthlyBudget"]["Properties"]["Budget"]["BudgetLimit"]["Amount"] = 160
                with self.assertRaises(ValueError):
                    check_preview(describe, template, stack, ACCOUNT, CHANGE)

    def test_identity_scope_status_and_pagination(self):
        for index, edits in (
            (0, {"ChangeSetId": CHANGE[:-1] + "0", "StackId": STACK_ID.replace("ap-northeast-1", "us-east-1"),
                 "StackName": "another-stack", "ExecutionStatus": "EXECUTE_COMPLETE", "Status": "FAILED",
                 "NextToken": "page-2", "IncludeNestedStacks": True, "ImportExistingResources": True,
                 "Capabilities": ["CAPABILITY_IAM"], "ParentChangeSetId": CHANGE}),
            (1, {"NextToken": None, "StagesAvailable": ["Processed"]}),
            (2, {"NextToken": "page-2", "Stacks": [{"StackId": STACK_ID, "StackName": STACK, "StackStatus": "CREATE_COMPLETE"}]}),
        ):
            for key, value in edits.items():
                with self.subTest(key=key):
                    case = fixture()
                    case[index][key] = value
                    with self.assertRaises(ValueError):
                        check_preview(*case, ACCOUNT, CHANGE)

    def test_resource_actions_and_templates(self):
        for key, value in (("Action", "Modify"), ("Action", "Remove"), ("Action", "Import"),
                           ("Replacement", "Conditional"), ("ResourceType", "AWS::Lambda::Function"),
                           ("PhysicalResourceId", "live-resource")):
            with self.subTest(key=key, value=value):
                case = fixture()
                case[0]["Changes"][0]["ResourceChange"][key] = value
                with self.assertRaises(ValueError):
                    check_preview(*case, ACCOUNT, CHANGE)
        for mode in ("extra-duplicate", "extra-sns", "missing", "different-budget", "duplicate-json"):
            case = fixture()
            if mode == "extra-duplicate":
                case[0]["Changes"].append(copy.deepcopy(case[0]["Changes"][0]))
            elif mode == "extra-sns":
                case[0]["Changes"].append({"Type": "Resource", "ResourceChange": {
                    "LogicalResourceId": "ThresholdTopic", "ResourceType": "AWS::SNS::Topic",
                    "Action": "Add",
                }})
            elif mode == "missing":
                case[0]["Changes"].pop()
            elif mode == "different-budget":
                data = json.loads(case[1]["TemplateBody"])
                data["Resources"]["MonthlyBudget"]["Properties"]["Budget"]["BudgetLimit"]["Amount"] = 160
                case[1]["TemplateBody"] = json.dumps(data)
            else:
                case[1]["TemplateBody"] = '{"Resources": {},' + case[1]["TemplateBody"][1:]
            with self.subTest(mode=mode), self.assertRaises(ValueError):
                check_preview(*case, ACCOUNT, CHANGE)

    def test_cli_verdict_only(self):
        for valid in (True, False):
            with tempfile.TemporaryDirectory() as directory:
                inputs = fixture()
                if not valid:
                    inputs[1]["TemplateBody"] = "PRIVATE_CONTENT"
                paths = []
                for i, data in enumerate(inputs):
                    path = Path(directory) / str(i)
                    path.write_text(json.dumps(data))
                    paths.append(str(path))
                got = subprocess.run(
                    [sys.executable, "-B", str(Path(__file__).with_name("monitor_change_set.py")),
                     *paths, ACCOUNT, CHANGE], capture_output=True, text=True, check=False,
                )
                self.assertEqual((got.returncode, got.stdout, got.stderr),
                                 (0 if valid else 1, (MATCH if valid else HOLD) + "\n", ""))


if __name__ == "__main__":
    unittest.main()
