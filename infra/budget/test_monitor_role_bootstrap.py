import json
import unittest
from pathlib import Path

from monitor_role_bootstrap import LOGICAL, PASS, SESSION, STACK, bootstrap, resolved_tree
from monitor_preview_role import ROLE_NAME, ROLE_PATH, role_template

ACCOUNT = "123456789012"
RUN = "123"
UUID = "01234567-0123-4567-89ab-0123456789ab"
PREFIX = f"arn:aws:cloudformation:ap-northeast-1:{ACCOUNT}:"
NAME = f"budget-preview-identity-{RUN}-1"
CS = f"{PREFIX}changeSet/{NAME}/{UUID}"
SID = f"{PREFIX}stack/{STACK}/{UUID}"


class Bootstrap(unittest.TestCase):
    def test_workflow_requires_fixed_scope_and_no_role_passing(self):
        path = Path(__file__).resolve().parents[2] / ".github/workflows/aws-bootstrap-budget-preview-role.yml"
        source = path.read_text()
        for value in ("workflow_dispatch:", "github.actor_id == '51231871'",
                      "github.ref == 'refs/heads/main'", "github.run_attempt == '1'",
                      "CREATE-BUDGET-PREVIEW-IDENTITY", "ipad-game-budget-preview-identity",
                      "inline-session-policy:", "cloudformation:RoleArn"):
            self.assertIn(value, source)
        for value in ("push:", "pull_request:", "iam:PassRole", "iam:DeleteRole", "iam:AttachRolePolicy",
                      "cloudformation:DeleteStack", "upload-artifact"):
            self.assertNotIn(value, source)

    def test_single_exact_add_and_readback(self):
        for mode in ("pass", "wrong-diff", "existing-role", "existing-stack", "changed-preview", "wrong-readback"):
            with self.subTest(mode=mode):
                self._scenario(mode)

    def _scenario(self, mode):
        history, executed, views = [], False, 0
        props = resolved_tree(role_template()["Resources"][LOGICAL]["Properties"], ACCOUNT)

        def aws(service, action, *args, **kwargs):
            nonlocal executed, views
            history.append(action)
            if action == "get-caller-identity":
                return {"Account": ACCOUNT, "Arn": f"arn:aws:sts::{ACCOUNT}:assumed-role/ipad-game-github-developer/{SESSION}"}
            if action == "get-role":
                if kwargs.get("absent") and mode != "existing-role":
                    return None
                return {"Role": {"Arn": f"arn:aws:iam::{ACCOUNT}:role{ROLE_PATH}{ROLE_NAME}",
                                 "Path": ROLE_PATH, "RoleName": ROLE_NAME, "MaxSessionDuration": 3600,
                                 "AssumeRolePolicyDocument": props["AssumeRolePolicyDocument"]}}
            if action == "describe-stacks":
                if kwargs.get("absent") and mode != "existing-stack":
                    return None
                return {"Stacks": [{"StackName": STACK, "StackId": SID,
                                   "StackStatus": "CREATE_COMPLETE" if executed else "REVIEW_IN_PROGRESS"}]}
            if action == "create-change-set":
                return {"Id": CS, "StackId": SID}
            if action == "describe-change-set":
                views += 1
                return {"StackId": SID, "StackName": STACK, "ChangeSetName": NAME, "ChangeSetId": CS,
                        "Status": "CREATE_COMPLETE", "ExecutionStatus": "AVAILABLE",
                        "Capabilities": ["CAPABILITY_NAMED_IAM"],
                        "Changes": [{"Type": "Resource", "ResourceChange": {
                            "LogicalResourceId": LOGICAL, "ResourceType": "AWS::IAM::Role",
                            "Action": "Modify" if mode == "wrong-diff" or mode == "changed-preview" and views == 2 else "Add"}}]}
            if action == "get-template":
                return {"TemplateBody": json.dumps(role_template())}
            if action == "execute-change-set":
                self.assertEqual(args, ("--change-set-name", CS, "--client-request-token", NAME + "-execute"))
                executed = True
                return None
            if action == "list-role-policies":
                return {"PolicyNames": ["OnlyNotificationPreview"]}
            if action == "list-attached-role-policies":
                return {"AttachedPolicies": ["unexpected"] if mode == "wrong-readback" else []}
            if action == "get-role-policy":
                return {"PolicyDocument": props["Policies"][0]["PolicyDocument"]}
            self.fail(action)

        if mode == "pass":
            self.assertEqual(bootstrap(ACCOUNT, RUN, aws, lambda _: None), PASS)
        else:
            with self.assertRaises(ValueError):
                bootstrap(ACCOUNT, RUN, aws, lambda _: None)
        self.assertEqual(history.count("execute-change-set"), int(mode in {"pass", "wrong-readback"}))
        self.assertEqual(history.count("create-change-set"), int(mode not in {"existing-role", "existing-stack"}))


if __name__ == "__main__":
    unittest.main()
