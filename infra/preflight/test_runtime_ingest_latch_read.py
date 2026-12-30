from copy import deepcopy
import unittest

from runtime_ingest_latch_read import ABSENT, ATTACHED, POLICY, ROLE, SESSION, observe


class ExactRuntimeRoleTest(unittest.TestCase):
    def setUp(self):
        self.account = "111111111111"
        self.arn = f"arn:aws:iam::{self.account}:policy/ipad-game/budget/{POLICY}"
        self.target = ("iam", "list-attached-role-policies", "--role-name", ROLE, "--no-paginate")
        self.role = ("iam", "get-role", "--role-name", ROLE)
        self.data = {
            ("sts", "get-caller-identity"): {
                "Account": self.account,
                "Arn": f"arn:aws:sts::{self.account}:assumed-role/ipad-game-github-developer/{SESSION}"},
            self.role: {"Role": {"Arn": f"arn:aws:iam::{self.account}:role/ipad-game/release/{ROLE}",
                                 "Path": "/ipad-game/release/", "RoleName": ROLE}},
            self.target: {"IsTruncated": False,
                          "AttachedPolicies": [{"PolicyName": POLICY, "PolicyArn": self.arn}]},
        }

    def test_attached_latch_is_stopped(self):
        calls = []

        def call(*args):
            calls.append(args)
            return self.data[args]

        self.assertEqual(observe(self.account, call), ATTACHED)
        self.assertEqual(calls, [("sts", "get-caller-identity"), self.role, self.target])

    def test_absence_explicitly_does_not_verify_write(self):
        self.data[self.target]["AttachedPolicies"] = []
        self.assertEqual(observe(self.account, lambda *a: self.data[a]), ABSENT)

    def test_partial_or_impostor_list_holds(self):
        for bad in ({"IsTruncated": True}, {"IsTruncated": None}, {"Marker": "more"},
                    {"AttachedPolicies": [{"PolicyArn": self.arn}]},
                    {"AttachedPolicies": [{"PolicyArn": self.arn.replace("/budget/", "/other/"),"PolicyName": POLICY}]},
                    {"AttachedPolicies": [{"PolicyArn": self.arn, "PolicyName": POLICY}] * 2}):
            with self.subTest(bad=bad):
                data = deepcopy(self.data)
                data[self.target].update(bad)
                with self.assertRaises(ValueError):
                    observe(self.account, lambda *a: data[a])

    def test_wrong_role_path_or_identity_holds(self):
        data = deepcopy(self.data)
        data[self.role]["Role"]["Path"] = "/"
        with self.assertRaises(ValueError):
            observe(self.account, lambda *a: data[a])
        data = deepcopy(self.data)
        data[("sts", "get-caller-identity")]["Arn"] = "wrong"
        with self.assertRaises(ValueError):
            observe(self.account, lambda *a: data[a])


if __name__ == "__main__":
    unittest.main()
