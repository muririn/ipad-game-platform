from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock

import account_preflight as guard
import historical_reconcile_readonly as ro


class EntryPoint(unittest.TestCase):
    def setUp(self):
        self.env = {"GITHUB_REPOSITORY": "muririn/ipad-game-platform", "GITHUB_REPOSITORY_ID": "1499292716",
                    "GITHUB_ACTOR_ID": "51231871", "GITHUB_TRIGGERING_ACTOR": "muririn",
                    "GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_REF": "refs/heads/main",
                    "GITHUB_SHA": "a" * 40, "GITHUB_RUN_ATTEMPT": "1", "EXPECTED_ACCOUNT": "012345678901"}
        self.caller = {"Account": "012345678901", "Arn": (
            "arn:aws:sts::012345678901:assumed-role/ipad-game-github-developer/" + ro.SESSION)}
        self.read = Mock(return_value=self.caller)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name)
        (self.path / "storage.template.json").write_bytes(b"source")
        (self.path / "storage.manifest.json").write_bytes(b"manifest")

    def test_wrong_trigger_and_retry_are_rejected_before_even_identity(self):
        for key, value in (("GITHUB_RUN_ATTEMPT", "2"), ("GITHUB_EVENT_NAME", "pull_request"),
                           ("GITHUB_REF", "refs/heads/feature/638"), ("EXPECTED_ACCOUNT", "wrong")):
            with self.assertRaises(guard.Hold):
                ro.inspect(self.path, {**self.env, key: value}, read=self.read)
        self.read.assert_not_called()

    def test_wrong_identity_does_not_reach_reconciliation(self):
        self.read.return_value = {**self.caller, "Arn": "another"}
        reconcile = Mock()
        with self.assertRaisesRegex(guard.Hold, "^READONLY_UNCONFIRMED_IDENTITY$"):
            ro.inspect(self.path, self.env, read=self.read, reconcile=reconcile)
        reconcile.assert_not_called()

    def test_fixed_artifact_is_passed_and_write_rejected(self):
        def reconcile(env, **kw):
            self.assertEqual(env, self.env)
            self.assertEqual((kw["raw"], kw["manifest"]), (b"source", b"manifest"))
            kw["read"]("cloudformation", "execute-change-set")
        with self.assertRaises(guard.Hold):
            ro.inspect(self.path, self.env, read=self.read, reconcile=reconcile)
        self.read.assert_called_once_with("sts", "get-caller-identity")

    def test_inventory_failure_is_distinct_and_does_not_print_aws_errors(self):
        self.read.side_effect = [self.caller, guard.Hold("potentially sensitive detail")]
        def reconcile(_env, **kw):
            kw["read"]("cloudformation", "list-change-sets", StackName="exact-stack")
        with self.assertRaisesRegex(guard.Hold, "^READONLY_UNCONFIRMED_INVENTORY$"):
            ro.inspect(self.path, self.env, read=self.read, reconcile=reconcile)


if __name__ == "__main__":
    unittest.main()
