import json
import unittest

import apply_stopped_release as v2
from stopped_release_policy_candidate import draft_policies
from test_apply_stopped_release import ACCOUNT, STACK

V3 = "ipad-game-release-stopped-v3"


def allowed(statements, action):
    return [s for s in statements if action in ([s["Action"]] if isinstance(s["Action"], str) else s["Action"])]


class PolicyCandidateTests(unittest.TestCase):
    def setUp(self):
        self.template = v2.template()

    def test_same_session_overflows_but_split_fits(self):
        legacy = json.loads(v2.policy_for(ACCOUNT, STACK, self.template, execute=True))
        execution, readback = draft_policies(ACCOUNT, STACK, V3, self.template)
        read, = [s for s in json.loads(execution)["Statement"] if s["Action"] == "iam:GetRole"]
        legacy["Statement"].append(read)
        self.assertGreater(len(json.dumps(legacy, separators=(",", ":")).encode()), 2048)
        for policy in execution, readback:
            self.assertLessEqual(len(policy.encode()), 2048)
            self.assertNotIn("*", policy)

    def test_exact_two_names_only_for_read_and_same_mutating_scope(self):
        execution, readback = map(lambda x: json.loads(x)["Statement"],
                                  draft_policies(ACCOUNT, STACK, V3, self.template))
        _, stop = v2.iam_targets(ACCOUNT, self.template)
        names = [f"arn:aws:iam::{ACCOUNT}:role/ipad-game-static-publisher",
                 f"arn:aws:iam::{ACCOUNT}:role/ipad-game-runtime-ingest"]
        for items in execution, readback:
            bare, = [s for s in items if s["Action"] == "iam:GetRole"]
            self.assertEqual(bare["Resource"], names)
        original = json.loads(v2.policy_for(ACCOUNT, STACK, self.template, execute=True))["Statement"]
        for action in ("iam:CreateRole", "iam:AttachRolePolicy", "iam:DeleteRolePolicy",
                       "iam:DetachRolePolicy", "iam:DeleteRole", "iam:CreatePolicy", "iam:DeletePolicy"):
            self.assertEqual(allowed(execution, action), allowed(original, action))
            self.assertFalse(allowed(readback, action))
        detach, = allowed(execution, "iam:DetachRolePolicy")
        self.assertEqual(detach["Condition"]["ArnEquals"]["iam:PolicyARN"], stop)
        self.assertFalse(allowed(readback, "cloudformation:ExecuteChangeSet"))
        self.assertFalse(allowed(execution, "cloudformation:CreateChangeSet"))

    def test_invalid_stack_and_retired_names_are_rejected(self):
        for name in ("", v2.p.OLD, v2.p.CHANGE):
            with self.assertRaises(ValueError):
                draft_policies(ACCOUNT, STACK, name, self.template)
        with self.assertRaises(ValueError):
            draft_policies(ACCOUNT, STACK.rsplit("/", 1)[0] + "/*", V3, self.template)


if __name__ == "__main__":
    unittest.main()
