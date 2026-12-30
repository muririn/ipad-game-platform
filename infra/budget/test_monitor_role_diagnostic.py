import subprocess
import unittest
from pathlib import Path

from monitor_role_bootstrap import resolved_tree
from monitor_preview_role import ROLE_NAME, ROLE_PATH, role_template
from monitor_role_diagnostic import SESSION, STACK, ReadHold, check, transport

ACCOUNT = "123456789012"


class Diagnostic(unittest.TestCase):
    def exercise(self, role, stack, calls):
        props = resolved_tree(role_template()["Resources"]["BudgetPreviewRole"]["Properties"], ACCOUNT)

        def aws(service, verb, *args, **kwargs):
            calls.append(verb)
            if verb == "get-caller-identity":
                return {"Account": ACCOUNT,
                        "Arn": f"arn:aws:sts::{ACCOUNT}:assumed-role/ipad-game-github-developer/{SESSION}"}
            if verb == "get-role" and role in ("match", "extra"):
                return {"Role": {**props, "Arn": f"arn:aws:iam::{ACCOUNT}:role{ROLE_PATH}{ROLE_NAME}"}}
            if verb in ("get-role", "describe-stacks"):
                expected = role if verb == "get-role" else stack
                if expected == "denied":
                    raise ReadHold("AUTHZ")
                if expected is None:
                    self.assertTrue(kwargs["absent"])
                    return None
                return {"Stacks": [{"StackName": STACK, "StackStatus": stack,
                                    "StackId": f"arn:aws:cloudformation:ap-northeast-1:{ACCOUNT}:stack/{STACK}/id"}]}
            if verb == "list-role-policies":
                return {"PolicyNames": ["OnlyNotificationPreview"]}
            if verb == "list-attached-role-policies":
                return {"AttachedPolicies": [] if role == "match" else ["unexpected"]}
            if verb == "get-role-policy":
                return props["Policies"][0]
            self.fail("outside diagnostic: " + verb)

        return check(ACCOUNT, aws)

    def test_distinct_actual_states(self):
        for role, stack, verdict in (
            (None, None, "STACK_ABSENT_ROLE_ABSENT"),
            (None, "REVIEW_IN_PROGRESS", "STACK_PREVIEW_ROLE_ABSENT"),
            ("match", "CREATE_COMPLETE", "STACK_READY_ROLE_MATCH"),
            ("extra", "CREATE_COMPLETE", "STACK_READY_ROLE_MISMATCH"),
        ):
            self.assertEqual(self.exercise(role, stack, []), "BUDGET_PREVIEW_ROLE_DIAG_" + verdict)

    def test_denials_not_absence_and_reads_independent(self):
        for role, stack, verdict in (
            ("denied", "REVIEW_IN_PROGRESS", "STACK_PREVIEW_ROLE_AUTHZ"),
            ("match", "denied", "STACK_AUTHZ_ROLE_MATCH"),
            ("denied", "denied", "STACK_AUTHZ_ROLE_AUTHZ"),
        ):
            calls = []
            self.assertEqual(self.exercise(role, stack, calls), "BUDGET_PREVIEW_ROLE_DIAG_" + verdict)
            self.assertIn("describe-stacks", calls)
            self.assertIn("get-role", calls)

    def test_cli_classifies_only_exact_expected_service_operation(self):
        for code, op, result in (
            ("NoSuchEntity", "GetRole", None),
            ("AccessDenied", "GetRole", "AUTHZ"),
            ("ExpiredToken", "GetRole", "AUTH_ENV"),
            ("AccessDenied", "ListRoles", "UNPARSED"),
        ):
            def fake(*args, **kwargs):
                error = f"An error occurred ({code}) when calling the {op} operation: protected text"
                return subprocess.CompletedProcess(args, 254, b"", error.encode())
            aws = transport("/aws", {}, run=fake)
            if result is None:
                self.assertIsNone(aws("iam", "get-role", "--role-name", ROLE_NAME, absent=True))
            else:
                with self.assertRaisesRegex(ReadHold, "^" + result + "$"):
                    aws("iam", "get-role", "--role-name", ROLE_NAME, absent=True)

    def test_workflow_cannot_write_or_toggle_budget(self):
        src = (Path(__file__).resolve().parents[2] / ".github/workflows/aws-budget-preview-role-readonly.yml").read_text()
        for item in ("cloudformation:DescribeStacks", "iam:GetRole", "inline-session-policy:", "github.run_attempt == '1'"):
            self.assertIn(item, src)
        for item in ("push:", "CreateChangeSet", "ExecuteChangeSet", "iam:CreateRole", "DeleteStack", "BUDGET_ALERT_EMAIL"):
            self.assertNotIn(item, src)


if __name__ == "__main__":
    unittest.main()
