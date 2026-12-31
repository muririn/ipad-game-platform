import copy
import json
import unittest

from check_close_preview import AFTER, ALLOWED, STACK, TEMPLATE, check_preview


class ClosePreviewTest(unittest.TestCase):
    def setUp(self):
        self.account = "111122223333"
        self.region = "eu-west-1"
        self.before = {"DevelopmentEnabled": "true", "ProjectDeploymentEnabled": "false",
                       "ProjectAdministratorEnabled": "true"}
        arn = f"arn:aws:cloudformation:{self.region}:{self.account}"
        stack_id = arn + ":stack/" + STACK + "/aa-bb"
        def params(d):
            return [{"ParameterKey": k, "ParameterValue": v} for k, v in d.items()]
        self.current = {"StackId": stack_id, "StackName": STACK, "StackStatus": "UPDATE_COMPLETE",
                        "Parameters": params(self.before)}
        role = {"LogicalResourceId": "DeveloperRole", "PhysicalResourceId": "ipad-game-github-developer",
                "ResourceType": "AWS::IAM::Role", "Action": "Modify", "Replacement": "False",
                "Scope": ["Properties"], "Details": [{"Target": {"Attribute": "Properties", "Name": n,
                    "RequiresRecreation": "Never"}} for n in sorted(ALLOWED)]}
        self.preview = {"ChangeSetId": arn + ":changeSet/ipad-close-ci-fixture/a-b",
                        "StackId": stack_id, "StackName": STACK, "Status": "CREATE_COMPLETE",
                        "ExecutionStatus": "AVAILABLE", "Parameters": params(AFTER),
                        "Changes": [{"Type": "Resource", "ResourceChange": role}]}
        self.template = json.loads(TEMPLATE.read_text(encoding="utf-8"))

    def check(self):
        return check_preview(self.account, self.region, self.before, self.current, self.preview, self.template,
                             json.loads(TEMPLATE.read_text(encoding="utf-8")))

    def test_exact_parameter_only_closeout(self):
        self.assertEqual(self.check(), "MATCH_LEGACY_ROLE_PREVIEW_ONLY")

    def test_pagination_replacement_unknown_target_scope_and_unchanged_admin_stop(self):
        original = self.preview
        def role():
            return self.preview["Changes"][0]["ResourceChange"]
        for alter in (
            lambda: self.preview.update(NextToken="next"),
            lambda: self.preview["Changes"].append(self.preview["Changes"][0]),
            lambda: role().update(Replacement="Conditional"),
            lambda: role()["Details"][0]["Target"].update(Name="RoleName"),
            lambda: role()["Details"].pop(),
            lambda: self.preview.update(Parameters=self.current["Parameters"]),
        ):
            with self.subTest(alter=alter):
                self.preview = copy.deepcopy(original)
                alter()
                with self.assertRaises(ValueError):
                    self.check()

    def test_independently_pinned_region_and_parameter_inventory(self):
        self.region = "ap-northeast-1"
        with self.assertRaises(ValueError):
            self.check()
        self.region = "eu-west-1"
        self.before["ProjectDeploymentEnabled"] = "true"
        with self.assertRaises(ValueError):
            self.check()
        for param in self.current["Parameters"]:
            if param["ParameterKey"] == "ProjectDeploymentEnabled":
                param["ParameterValue"] = "true"
        self.assertEqual(self.check(), "MATCH_LEGACY_ROLE_PREVIEW_ONLY")
        self.current["RoleARN"] = "arn:aws:iam::111122223333:role/example"
        with self.assertRaises(ValueError):
            self.check()

    def test_template_drift_and_nonexact_account_stop(self):
        self.template["Resources"]["RuntimeBoundary"] = {}
        with self.assertRaises(ValueError):
            self.check()
        self.template = json.loads(TEMPLATE.read_text(encoding="utf-8"))
        self.account = "999900001111"
        with self.assertRaises(ValueError):
            self.check()


if __name__ == "__main__":
    unittest.main()
