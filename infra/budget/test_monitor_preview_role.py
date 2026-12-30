import unittest

from monitor_preview_role import role_template


class PreviewRole(unittest.TestCase):
    def setUp(self):
        self.template = role_template()
        self.role = self.template["Resources"]["BudgetPreviewRole"]["Properties"]
        self.statements = self.role["Policies"][0]["PolicyDocument"]["Statement"]

    def test_only_new_role_no_managed_policy_or_external_principal(self):
        self.assertEqual(list(self.template["Resources"]), ["BudgetPreviewRole"])
        self.assertNotIn("ManagedPolicyArns", self.role)
        self.assertEqual(self.role["Path"] + self.role["RoleName"], "/ipad-game/budget/ipad-game-budget-preview")
        trust, = self.role["AssumeRolePolicyDocument"]["Statement"]
        self.assertEqual(trust["Condition"], {"StringEquals": {
            "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
            "token.actions.githubusercontent.com:sub":
                "repo:muririn@51231871/ipad-game-platform@1499292716:environment:production",
        }})
        self.assertEqual(trust["Action"], "sts:AssumeRoleWithWebIdentity")
        self.assertEqual(trust["Principal"]["Federated"]["Fn::Sub"],
                         "arn:${AWS::Partition}:iam::${AWS::AccountId}:oidc-provider/token.actions.githubusercontent.com")

    def test_only_fixed_preview_and_read_apis(self):
        allows = [s for s in self.statements if s["Effect"] == "Allow"]
        actions = {a for s in allows for a in (s["Action"] if isinstance(s["Action"], list) else [s["Action"]])}
        self.assertEqual(actions, {"cloudformation:CreateChangeSet", "cloudformation:DescribeStacks",
                                   "cloudformation:DescribeChangeSet", "cloudformation:GetTemplate",
                                   "budgets:ViewBudget", "ce:ListCostAllocationTags"})
        for s in allows:
            if "cloudformation" in str(s["Action"]):
                self.assertEqual(s["Resource"]["Fn::Sub"],
                                 "arn:${AWS::Partition}:cloudformation:ap-northeast-1:${AWS::AccountId}:stack/ipad-game-budget-guard/*")
                self.assertEqual(s["Condition"]["StringEquals"]["aws:RequestedRegion"], "ap-northeast-1")
        create, = [s for s in allows if s["Action"] == "cloudformation:CreateChangeSet"]
        self.assertEqual(create["Condition"]["StringLike"], {"cloudformation:ChangeSetName": "budget-monitor-*"})
        self.assertEqual(create["Condition"]["Null"], {"cloudformation:RoleArn": "true"})

    def test_explicitly_denies_creation_update_delete_and_execution(self):
        deny, = [s for s in self.statements if s["Effect"] == "Deny"]
        self.assertEqual(deny["Resource"], "*")
        self.assertEqual(set(deny["Action"]), {f"cloudformation:{x}" for x in
            ("ExecuteChangeSet", "CreateStack", "UpdateStack", "DeleteStack", "DeleteChangeSet")})


if __name__ == "__main__":
    unittest.main()
