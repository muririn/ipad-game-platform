import json
import unittest

from account_preflight import Hold
from held_zip_update_policy import policy


class Scope(unittest.TestCase):
    def test_bounded_session_policy(self):
        account = "1" * 12
        run = "9" * 20
        raw = policy(account, run, "1")
        self.assertLessEqual(len(raw), 2048)
        statements = json.loads(raw)["Statement"]
        writers = [(a, s) for s in statements for a in s["Action"]
                   if a.split(":")[1].startswith(("Put", "Execute", "Create", "Delete", "Update"))]
        self.assertTrue(writers)
        for action, statement in writers:
            if action.startswith("cloudformation:"):
                self.assertEqual(statement["Condition"]["StringEquals"]["cloudformation:ChangeSetName"],
                                 f"held-zip-artifacts-v1-{run}-1")
                self.assertTrue(statement["Resource"].endswith(":stack/ipad-game-app-storage/*"))
            else:
                self.assertEqual(statement["Resource"], f"arn:aws:s3:::ipad-game-lambda-artifacts-{account}-ap-northeast-1")
                self.assertNotIn("Object", action)
        self.assertNotIn("iam:", raw)
        self.assertNotIn("Delete", raw)

    def test_rerun_and_bad_account_are_rejected(self):
        for a, attempt in (("1" * 12, "2"), ("bad", "1")):
            with self.assertRaises(Hold):
                policy(a, "123", attempt)
