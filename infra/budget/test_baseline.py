"""No AWS, dependencies, account IDs, or subscriber addresses."""
import copy
import json
import os
import unittest
from pathlib import Path
from types import ModuleType
from unittest.mock import Mock, patch

TEMPLATE = json.loads(Path(__file__).with_name("baseline.json").read_text())
RESOURCES = TEMPLATE["Resources"]
PROPERTIES = RESOURCES["FreezeRuntime"]["Properties"]
TARGET = "synthetic-exact-function"
TOPIC = "synthetic-exact-topic"
TAG = {"TagKeyValue": ["user:IpadGameBudgetScope$production"]}
BUDGET = {"BudgetName": "ipad-game-monthly-cost-guard", "BudgetType": "COST",
          "TimeUnit": "MONTHLY", "CostFilters": TAG,
          "BudgetLimit": {"Unit": "USD", "Amount": "16"},
          "CalculatedSpend": {"ActualSpend": {"Unit": "USD", "Amount": "16"}}}
EVENT = {"Records": [{"EventSource": "aws:sns", "Sns": {"TopicArn": TOPIC}}]}


class Baseline(unittest.TestCase):
    def test_template_has_no_default_enforcement_and_never_targets_developer(self):
        self.assertNotIn("Default", TEMPLATE["Parameters"]["ProjectTagCoverageVerified"])
        self.assertEqual(TEMPLATE["Parameters"]["FreezeEnabled"]["Default"], "false")
        self.assertTrue(TEMPLATE["Parameters"]["AlertEmail"]["NoEcho"])
        self.assertNotIn("ipad-game-github-developer", json.dumps(TEMPLATE))
        release = RESOURCES["FreezeRelease"]
        self.assertEqual(release["Condition"], "EnableFreeze")
        self.assertEqual(release["Properties"]["Definition"]["IamActionDefinition"]["Roles"],
                         ["ipad-game-github-release"])
        budget = RESOURCES["MonthlyBudget"]["Properties"]
        self.assertEqual(budget["Budget"]["CostFilters"], TAG)
        self.assertEqual([x["Notification"]["Threshold"] for x in budget["NotificationsWithSubscribers"]], [50, 80, 100])
        self.assertEqual({x["Notification"]["NotificationType"] for x in budget["NotificationsWithSubscribers"]}, {"ACTUAL"})
        topic_policy = RESOURCES["ThresholdTopicPolicy"]["Properties"]["PolicyDocument"]["Statement"][0]
        self.assertEqual(topic_policy["Principal"], {"Service": "budgets.amazonaws.com"})
        self.assertEqual(topic_policy["Condition"]["StringEquals"]["aws:SourceAccount"], {"Ref": "AWS::AccountId"})
        self.assertEqual(RESOURCES["InvokeFromBudgetTopic"]["Properties"]["SourceArn"], {"Ref": "ThresholdTopic"})

    def test_isolated_freeze_is_opt_in_and_scopes_attach_and_detach(self):
        self.assertEqual(TEMPLATE["Parameters"]["IsolatedReleaseFreezeEnabled"]["Default"], "false")
        self.assertEqual(TEMPLATE["Conditions"]["EnableIsolatedReleaseFreeze"], {
            "Fn::And": [{"Condition": "EnableFreeze"},
                       {"Fn::Equals": [{"Ref": "IsolatedReleaseFreezeEnabled"}, "true"]}]})
        targets = ["ipad-game-static-publisher", "ipad-game-runtime-ingest"]
        action = RESOURCES["FreezeIsolatedRelease"]
        self.assertEqual(action["Condition"], "EnableIsolatedReleaseFreeze")
        self.assertEqual(action["Properties"]["ExecutionRoleArn"],
                         {"Fn::GetAtt": ["IsolatedBudgetExecutionRole", "Arn"]})
        self.assertEqual(action["Properties"]["Definition"]["IamActionDefinition"], {
            "PolicyArn": {"Ref": "FreezeReleasePolicy"}, "Roles": targets})
        role = RESOURCES["IsolatedBudgetExecutionRole"]
        self.assertEqual(role["Condition"], "EnableIsolatedReleaseFreeze")
        stmt, = role["Properties"]["Policies"][0]["PolicyDocument"]["Statement"]
        self.assertEqual(stmt["Action"], ["iam:AttachRolePolicy", "iam:DetachRolePolicy"])
        release = json.loads((Path(__file__).resolve().parents[1] / "bootstrap" /
                              "release-isolation" / "release-roles.json").read_text())
        deployment_roles = [
            release["Resources"][key]["Properties"]
            for key in ("StaticPublisher", "RuntimeIngest")
        ]
        self.assertEqual([role["RoleName"] for role in deployment_roles], targets)
        self.assertEqual(stmt["Resource"], [
            {"Fn::Sub": "arn:${AWS::Partition}:iam::${AWS::AccountId}:role"
                        + role["Path"] + role["RoleName"]}
            for role in deployment_roles
        ])
        self.assertEqual(stmt["Condition"], {"ArnEquals": {"iam:PolicyARN": {"Ref": "FreezeReleasePolicy"}}})

    def invoke(self, event=EVENT, budget=BUDGET, zero=0, error=None):
        runtime = Mock()
        runtime.get_function_concurrency.return_value = (
            {"ReservedConcurrentExecutions": zero} if zero is not None else {}
        )
        budgets = Mock()
        budgets.describe_budget.return_value = {"Budget": budget}
        def client(service, *, region_name, config):
            self.assertIsNotNone(config)
            self.assertEqual(region_name, {"budgets": "us-east-1", "lambda": "ap-northeast-1"}[service])
            return {"budgets": budgets, "lambda": runtime}[service]
        boto = ModuleType("boto3")
        boto.client = Mock(side_effect=client)
        config = ModuleType("botocore.config")
        config.Config = Mock()
        with patch.dict("sys.modules", {"boto3": boto, "botocore": ModuleType("botocore"), "botocore.config": config}), \
             patch.dict(os.environ, {"BILLING_ACCOUNT": "synthetic", "ALERT_TOPIC": TOPIC, "TARGET_ARN": TARGET}, clear=True):
            env = {}
            exec(compile(PROPERTIES["Code"]["ZipFile"], "<inline budget handler>", "exec"), env)
            if error is not None:
                with self.assertRaises(error):
                    env["handle"](event, None)
                result = None
            else:
                result = env["handle"](event, None)
        return result, runtime, budgets

    def test_exact_scope_and_readback(self):
        result, runtime, _ = self.invoke()
        self.assertEqual(result, {"state": "frozen"})
        runtime.put_function_concurrency.assert_called_once_with(FunctionName=TARGET, ReservedConcurrentExecutions=0)
        runtime.get_function_concurrency.assert_called_once_with(FunctionName=TARGET)

    def test_nonzero_or_missing_readback_cannot_claim_frozen(self):
        for zero in (3, None, False, 0.0, "0"):
            with self.subTest(zero=zero):
                self.invoke(zero=zero, error=RuntimeError)

    def test_unknown_source_has_no_provider_calls(self):
        for bad in ({}, {"Records": [{"EventSource": "aws:sns", "Sns": {"TopicArn": "other"}}]}):
            _, runtime, budgets = self.invoke(event=bad, error=ValueError)
            runtime.put_function_concurrency.assert_not_called()
            budgets.describe_budget.assert_not_called()

    def test_insufficient_spend_no_write(self):
        budget = copy.deepcopy(BUDGET)
        budget["CalculatedSpend"]["ActualSpend"]["Amount"] = "15.99"
        result, runtime, _ = self.invoke(budget=budget)
        self.assertEqual(result, {"state": "below_limit"})
        runtime.put_function_concurrency.assert_not_called()

    def test_corrupted_amount_currency_or_scope_no_write(self):
        for field, wrong in (
            ("Amount", "NaN"),
            ("Unit", "JPY"),
            ("Scope", {}),
            ("Scope", {"TagKeyValue": [*TAG["TagKeyValue"], "user:IpadGameBudgetScope$other"]}),
        ):
            budget = copy.deepcopy(BUDGET)
            if field == "Scope":
                budget["CostFilters"] = wrong
            else:
                budget["CalculatedSpend"]["ActualSpend"][field] = wrong
            _, runtime, _ = self.invoke(budget=budget, error=ValueError)
            runtime.put_function_concurrency.assert_not_called()


if __name__ == "__main__":
    unittest.main()
