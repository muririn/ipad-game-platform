import copy
import unittest

from monitor_readback import RECEIPT, THRESHOLDS, check_monitor
from reconcile_candidate import APPROVED, Hold


def example():
    return dict(
        account="111111111111", region="ap-northeast-1",
        topic="arn:aws:sns:ap-northeast-1:111111111111:synthetic",
        recipient="placeholder@example.invalid",
        budget={"Budget": {"BudgetName": APPROVED["budgetName"], "BudgetType": "COST",
                           "TimeUnit": "MONTHLY", "BudgetLimit": {"Amount": "16.00", "Unit": "USD"},
                           "CostFilters": {"TagKeyValue": [APPROVED["tagFilter"]]},
                           "CostTypes": {"IncludeTax": False}}},
        notifications={"Notifications": [
            dict(NotificationType="ACTUAL", ComparisonOperator="GREATER_THAN", ThresholdType="PERCENTAGE",
                 Threshold=float(t), NotificationState="OK") for t in reversed(THRESHOLDS)
        ]},
        subscribers={t: {"Subscribers": (
            [{"SubscriptionType": "SNS", "Address": "arn:aws:sns:ap-northeast-1:111111111111:synthetic"}]
            if t == 100 else []
        ) + [{"SubscriptionType": "EMAIL", "Address": "placeholder@example.invalid"}]} for t in THRESHOLDS},
        actions={"Actions": []},
    )


class MonitorReadback(unittest.TestCase):
    def test_exact_unordered_match_never_claims_delivery(self):
        self.assertEqual(check_monitor(**example()), RECEIPT)

    def test_budget_scope_drift(self):
        for k, v in (("CostFilters", {}), ("FilterExpression", {"And": []}),
                     ("BudgetLimit", {"Amount": "16.01", "Unit": "USD"}),
                     ("CostTypes", {"IncludeTax": True})):
            item = example()
            item["budget"]["Budget"][k] = v
            with self.subTest(k=k), self.assertRaises(Hold):
                check_monitor(**item)

    def test_duplicate_notification_or_recipient_drift_is_held_without_addresses(self):
        item = example()
        item["notifications"]["Notifications"].append(copy.deepcopy(item["notifications"]["Notifications"][0]))
        with self.assertRaises(Hold):
            check_monitor(**item)
        item = example()
        item["subscribers"][100]["Subscribers"][1]["Address"] = "unexpected@example.invalid"
        with self.assertRaisesRegex(Hold, "^monitor subscribers drift$"):
            check_monitor(**item)

    def test_action_absence_requires_complete_observation(self):
        for actions in ({}, {"Actions": [], "NextToken": "more"}, {"Actions": [{}]}):
            with self.subTest(actions=actions), self.assertRaises(Hold):
                check_monitor(**(example() | {"actions": actions}))
        item = example()
        item["subscribers"][50]["NextToken"] = "more"
        with self.assertRaises(Hold):
            check_monitor(**item)


if __name__ == "__main__":
    unittest.main()
