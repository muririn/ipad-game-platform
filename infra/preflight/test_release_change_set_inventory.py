import json
import unittest
from types import SimpleNamespace

from release_change_set_inventory import ABSENT, SESSION, STACK, inventory

ACCOUNT = "000000000000"
STACK_ID = f"arn:aws:cloudformation:ap-northeast-1:{ACCOUNT}:stack/{STACK}/" + "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"


def reply(value=None, status=0, error=""):
    return SimpleNamespace(stdout=json.dumps(value), stderr=error, returncode=status)


class TestInventory(unittest.TestCase):
    def evaluate(self, stack=None, pages=(), account=ACCOUNT):
        stack_response = stack if stack is not None else reply({
            "Stacks": [{"StackId": STACK_ID, "StackName": STACK, "StackStatus": "CREATE_COMPLETE"}]})
        replies = iter([
            reply({"Account": ACCOUNT, "Arn": f"arn:aws:sts::{ACCOUNT}:assumed-role/ipad-game-github-developer/{SESSION}"}),
            stack_response, *pages
        ])
        return inventory(lambda *_: next(replies), account)

    def test_exact_service_absence(self):
        self.assertEqual(self.evaluate(reply(status=254, error=ABSENT)), "STACK_ABSENT")

    def test_service_error_does_not_prove_absence(self):
        self.assertEqual(self.evaluate(reply(status=254, error="(AccessDenied) sensitive")), "HOLD_DESCRIBE_DENIED")
        self.assertEqual(self.evaluate(reply(status=254, error="different response")), "HOLD_DESCRIBE_ERROR")
        self.assertEqual(self.evaluate(reply(status=252, error="unrecognized option")), "HOLD_DESCRIBE_CLI_ARGUMENT")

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

    def test_pagination_must_finish(self):
        page = reply({"Summaries": [], "NextToken": "continuation"})
        self.assertEqual(self.evaluate(pages=[page, page]), "HOLD")
        self.assertEqual(self.evaluate(pages=[page, reply({"Summaries": []})]), "NO_AVAILABLE_CHANGE_SET")


if __name__ == "__main__":
    unittest.main()
