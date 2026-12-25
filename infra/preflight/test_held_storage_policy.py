import json
import unittest

from account_preflight import Hold
from held_storage_policy import policy


class Scope(unittest.TestCase):
    def test_fits_sts_and_restricts_writes(self):
        account = "123456789012"
        raw = policy(account, "9" * 20, "9" * 10)
        self.assertLessEqual(len(raw), 2048)
        statements = json.loads(raw)["Statement"]
        actions = {a: s for s in statements for a in (
            s["Action"] if isinstance(s["Action"], list) else [s["Action"]])}
        self.assertTrue(all(not any(term in a.lower() for term in
                                   ("delete", "putobject", "updateconfiguration", "iam:", "passrole", "updatestack"))
                            for a in actions))
        execute = actions["cloudformation:ExecuteChangeSet"]
        self.assertEqual(execute["Resource"],
                         f"arn:aws:cloudformation:ap-northeast-1:{account}:stack/ipad-game-app-storage/*")
        self.assertEqual(execute["Condition"]["StringEquals"]["cloudformation:ChangeSetName"],
                         "first-storage-held-v1-" + "9" * 20 + "-" + "9" * 10)
        self.assertEqual(actions["s3:CreateBucket"]["Resource"], f"arn:aws:s3:::ipad-game-web-{account}-ap-northeast-1")
        self.assertEqual(actions["dynamodb:CreateTable"]["Resource"],
                         f"arn:aws:dynamodb:ap-northeast-1:{account}:table/ipad-game-data")
        self.assertEqual(actions["cloudfront:CreateDistributionWithTags"]["Condition"]["StringEquals"],
                         {"aws:RequestTag/Project": "ipad-game"})

    def test_unsupported_inputs_do_not_generate_policy(self):
        for inputs in (("*", "42", "1"), ("123456789012", "0", "1"),
                       ("123456789012", "42/../", "1"), ("123456789012", "42", "1\n")):
            with self.subTest(inputs=inputs), self.assertRaises(Hold):
                policy(*inputs)


if __name__ == "__main__":
    unittest.main()
