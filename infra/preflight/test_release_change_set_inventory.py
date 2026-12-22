import json
from unittest.mock import Mock
import unittest
from types import SimpleNamespace

from release_change_set_inventory import SESSION, STACK, inventory

ACCOUNT = "000000000000"
STACK_ID = f"arn:aws:cloudformation:ap-northeast-1:{ACCOUNT}:stack/{STACK}/" + "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"


def reply(value=None, status=0, error=""):
    return SimpleNamespace(stdout=json.dumps(value), stderr=error, returncode=status)


class TestInventory(unittest.TestCase):
    def evaluate(self, stack=None, pages=(), account=ACCOUNT):
        stack_response = stack if stack is not None else reply([[STACK_ID, "CREATE_COMPLETE"]])
        replies = iter([
            reply({"Account": ACCOUNT, "Arn": f"arn:aws:sts::{ACCOUNT}:assumed-role/ipad-game-github-developer/{SESSION}"}),
            stack_response, *pages
        ])
        return inventory(lambda *_: next(replies), account)

    def test_completed_filtered_inventory_absence(self):
        self.assertEqual(self.evaluate(reply([])), "STACK_ABSENT")
        self.assertEqual(self.evaluate(reply({})), "HOLD_STACK_LIST_RESPONSE")

    def test_service_error_does_not_prove_absence(self):
        self.assertEqual(self.evaluate(reply(status=254, error="(AccessDenied) sensitive")), "HOLD_STACK_LIST_DENIED")
        self.assertEqual(self.evaluate(reply(status=254, error="different response")), "HOLD_STACK_LIST_ERROR")
        self.assertEqual(self.evaluate(reply(status=252, error="unrecognized option")), "HOLD_STACK_LIST_CLI_ARGUMENT")

    def test_empty_success(self):
        self.assertEqual(self.evaluate(pages=[reply({"Summaries": []})]), "NO_AVAILABLE_CHANGE_SET")

    def test_available_is_never_install_approval(self):
        row = {"StackId": STACK_ID, "Status": "CREATE_COMPLETE", "ExecutionStatus": "AVAILABLE"}
        self.assertEqual(self.evaluate(pages=[reply({"Summaries": [row]})]), "CANDIDATE_EXISTS_UNVERIFIED")

    def test_wrong_identity(self):
        self.assertEqual(self.evaluate(account="111111111111"), "HOLD")

    def test_foreign_stack(self):
        self.assertEqual(self.evaluate(pages=[reply({"Summaries": [{
            "StackId": "foreign", "Status": "CREATE_COMPLETE", "ExecutionStatus": "AVAILABLE"}]})]), "HOLD")

    def test_fixed_filter_and_cli_pagination_contract(self):
        row = {"StackId": STACK_ID, "Status": "CREATE_COMPLETE", "ExecutionStatus": "AVAILABLE"}
        invoke = Mock(side_effect=[
            reply({"Account": ACCOUNT, "Arn": f"arn:aws:sts::{ACCOUNT}:assumed-role/ipad-game-github-developer/{SESSION}"}),
            reply([[STACK_ID, "CREATE_COMPLETE"]]),
            reply({"Summaries": [], "NextToken": "opaque"}),
            reply({"Summaries": [row]}),
        ])
        self.assertEqual(inventory(invoke, ACCOUNT), "CANDIDATE_EXISTS_UNVERIFIED")
        args = [record.args for record in invoke.call_args_list]
        self.assertEqual(args[1][:3], ("cloudformation", "list-stacks", "--query"))
        self.assertIn(f"StackName=='{STACK}'", args[1][3])
        self.assertEqual(args[3][-2:], ("--starting-token", "opaque"))

    def test_pagination_must_finish(self):
        page = reply({"Summaries": [], "NextToken": "continuation"})
        self.assertEqual(self.evaluate(pages=[page, page]), "HOLD")
        self.assertEqual(self.evaluate(pages=[page, reply({"Summaries": []})]), "NO_AVAILABLE_CHANGE_SET")


if __name__ == "__main__":
    unittest.main()
