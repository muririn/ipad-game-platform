import json
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import stopped_release_preview as preview

ACCOUNT = "000000000000"
UUID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
STACK_ID = f"arn:aws:cloudformation:ap-northeast-1:{ACCOUNT}:stack/{preview.STACK}/{UUID}"
CHANGE_ID = f"arn:aws:cloudformation:ap-northeast-1:{ACCOUNT}:changeSet/{preview.CHANGE}/{UUID}"


def reply(value, code=0):
    return SimpleNamespace(returncode=code, stdout=json.dumps(value), stderr="")


def report():
    return {
        "StackId": STACK_ID, "StackName": preview.STACK,
        "ChangeSetId": CHANGE_ID, "ChangeSetName": preview.CHANGE,
        "Status": "CREATE_COMPLETE", "ExecutionStatus": "AVAILABLE",
        "Parameters": [{"ParameterKey": k, "ParameterValue": v}
                       for k, v in preview.PARAMETERS.items()],
        "Changes": [{"Type": "Resource", "ResourceChange": {
            "LogicalResourceId": k, "ResourceType": v, "Action": "Add"
        }} for k, v in preview.TYPES.items()]
    }


class TestPreview(unittest.TestCase):
    def evaluate(self, changes=None, body=None):
        invoke = Mock(side_effect=[
            reply({"StackId": STACK_ID, "Id": CHANGE_ID}),
            reply(report() if changes is None else changes),
            reply({"TemplateBody": preview.SOURCE.read_text() if body is None else body}),
        ])
        with patch.object(preview.scan, "inventory", return_value="STACK_ABSENT"):
            result = preview.prepare(invoke, ACCOUNT)
        return result, [record.args for record in invoke.call_args_list]

    def test_exact_held_preview(self):
        result, calls = self.evaluate()
        self.assertEqual(result, "STOPPED_PREVIEW_VERIFIED_NOT_EXECUTED")
        self.assertEqual([x[1] for x in calls], ["create-change-set", "describe-change-set", "get-template"])
        self.assertIn("ParameterKey=ReleaseLatch,ParameterValue=stopped", calls[0])
        self.assertIn("ParameterKey=CreateReleaseRoles,ParameterValue=true", calls[0])
        self.assertIn("CAPABILITY_NAMED_IAM", calls[0])
        self.assertIn("CREATE", calls[0])
        self.assertNotIn("--role-arn", calls[0])

    def test_absence_must_be_proven_before_any_create(self):
        for outcome in ("HOLD", "NO_AVAILABLE_CHANGE_SET", "CANDIDATE_EXISTS_UNVERIFIED"):
            invoke = Mock()
            with patch.object(preview.scan, "inventory", return_value=outcome):
                self.assertEqual(preview.prepare(invoke, ACCOUNT), "HOLD_STACK_NOT_PROVEN_ABSENT")
            invoke.assert_not_called()

    def test_previous_preview_is_not_a_valid_replacement(self):
        self.assertEqual(preview.CHANGE, "stopped-bootstrap-v2")
        body = json.loads(preview.SOURCE.read_text())
        del body["Resources"]["ReleaseStop"]["Properties"]["ManagedPolicyName"]
        self.assertEqual(self.evaluate(body=body)[0], "HOLD_TEMPLATE_READBACK")

    def test_reject_unexpected_template(self):
        self.assertEqual(self.evaluate(body={})[0], "HOLD_TEMPLATE_READBACK")

    def test_reject_enabled_previous_value_and_tokens(self):
        for key, value in [
            ("Parameters", [{"ParameterKey": "ReleaseLatch", "ParameterValue": "enabled"}]),
            ("Parameters", [{"ParameterKey": "ReleaseLatch", "UsePreviousValue": True},
                            {"ParameterKey": "CreateReleaseRoles", "ParameterValue": "true"}]),
            ("NextToken", "opaque"), ("IncludeNestedStacks", True),
            ("ExecutionStatus", "EXECUTE_COMPLETE")
        ]:
            with self.subTest(key=key, value=value):
                self.assertEqual(self.evaluate({**report(), key: value})[0], "HOLD_PREVIEW_SCOPE")

    def test_reject_unexpected_actions_and_identity(self):
        changed = report()
        changed["Changes"][0]["ResourceChange"]["Action"] = "Modify"
        self.assertEqual(self.evaluate(changed)[0], "HOLD_PREVIEW_SCOPE")
        self.assertEqual(self.evaluate({**report(), "StackId": "foreign"})[0], "HOLD_DESCRIBE_IDENTITY")

    def test_reject_wrapper_hook(self):
        changed = report()
        changed["Changes"][0]["HookInvocationCount"] = 1
        self.assertEqual(self.evaluate(changed)[0], "HOLD_PREVIEW_SCOPE")

    def test_creation_failure_never_retries(self):
        invoke = Mock(return_value=reply({}, code=254))
        with patch.object(preview.scan, "inventory", return_value="STACK_ABSENT"):
            self.assertEqual(preview.prepare(invoke, ACCOUNT), "HOLD_CREATE_RESULT")
        self.assertEqual(invoke.call_count, 1)

    def test_template_digest_must_match_before_aws(self):
        invoke = Mock()
        with patch.object(preview, "DIGEST", "0" * 64):
            self.assertEqual(preview.prepare(invoke, ACCOUNT), "HOLD_TEMPLATE")
        invoke.assert_not_called()


if __name__ == "__main__":
    unittest.main()
