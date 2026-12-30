import copy
from pathlib import Path
import subprocess
import sys
import unittest

from monitor_input import ENV_NAME, FORMAT_OK, INVALID, MISSING

from monitor_preflight import MATCH, STACK, TAG, check_preflight
from monitor_preflight_source import read_preflight
from monitor_readback import RECEIPT, THRESHOLDS, check_monitor
from reconcile_candidate import APPROVED, Hold


def example():
    return dict(
        account="111111111111", region="ap-northeast-1",
        recipient="placeholder@example.invalid",
        budget={"Budget": {"BudgetName": APPROVED["budgetName"], "BudgetType": "COST",
                           "TimeUnit": "MONTHLY", "BudgetLimit": {"Amount": "16.00", "Unit": "USD"},
                           "CostFilters": {"TagKeyValue": [APPROVED["tagFilter"]]},
                           "CostTypes": {"IncludeTax": False}}},
        notifications={"Notifications": [
            dict(NotificationType="ACTUAL", ComparisonOperator="GREATER_THAN", ThresholdType="PERCENTAGE",
                 Threshold=float(t), NotificationState="OK") for t in reversed(THRESHOLDS)
        ]},
        subscribers={t: {"Subscribers": [
            {"SubscriptionType": "EMAIL", "Address": "placeholder@example.invalid"}
        ]} for t in THRESHOLDS},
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
        item["subscribers"][100]["Subscribers"][0]["Address"] = "unexpected@example.invalid"
        with self.assertRaisesRegex(Hold, "^monitor subscribers drift$"):
            check_monitor(**item)

    def test_rejects_extra_sns_subscription(self):
        item = example()
        item["subscribers"][100]["Subscribers"].append(
            {"SubscriptionType": "SNS", "Address": "arn:aws:sns:ap-northeast-1:111111111111:synthetic"})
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



def initial_evidence():
    account = "111111111111"
    return dict(
        expected_account=account,
        identity={"Account": account, "ResponseMetadata": {"HTTPStatusCode": 200}},
        stack={"request": {"operation": "DescribeStacks", "account": account,
                           "region": APPROVED["region"], "StackName": STACK},
               "response": {"Error": {"Code": "ValidationError",
                                      "Message": f"Stack with id {STACK} does not exist"},
                            "ResponseMetadata": {"HTTPStatusCode": 400}}},
        budget={"request": {"operation": "DescribeBudget", "AccountId": account,
                            "BudgetName": APPROVED["budgetName"]},
                "response": {"Error": {"Code": "NotFoundException"},
                             "ResponseMetadata": {"HTTPStatusCode": 400}}},
        tags={"request": {"operation": "ListCostAllocationTags", "account": account, "TagKeys": [TAG]},
              "response": {"CostAllocationTags": [{"TagKey": TAG, "Status": "Active", "Type": "UserDefined"}],
                           "ResponseMetadata": {"HTTPStatusCode": 200}}},
    )


class MonitorInitialEvidence(unittest.TestCase):
    def reject(self, error, edit):
        evidence = initial_evidence()
        edit(evidence)
        with self.assertRaisesRegex(Hold, "^" + error + "$"):
            check_preflight(**evidence)

    def test_exact_mock_matches_without_granting_authority(self):
        self.assertEqual(check_preflight(**initial_evidence()), MATCH)

    def test_incorrect_account_region_resource_or_call(self):
        self.reject("HOLD_IDENTITY", lambda e: e["identity"].update(Account="222222222222"))
        for name, key, bad, reason in (
            ("stack", "region", "us-east-1", "HOLD_STACK_SCOPE"),
            ("stack", "StackName", "other", "HOLD_STACK_SCOPE"),
            ("budget", "operation", "ListBudgets", "HOLD_BUDGET_SCOPE"),
            ("budget", "AccountId", "222222222222", "HOLD_BUDGET_SCOPE"),
            ("budget", "BudgetName", "other", "HOLD_BUDGET_SCOPE"),
            ("tags", "TagKeys", ["Project"], "HOLD_TAG_SCOPE"),
        ):
            with self.subTest(name=name, key=key):
                self.reject(reason, lambda e: e[name]["request"].update({key: bad}))

    def test_stack_permission_generic_error_and_existing_stack_never_prove_absence(self):
        for error in (
            {"Code": "AccessDenied", "Message": f"Stack with id {STACK} does not exist"},
            {"Code": "ValidationError", "Message": "invalid parameter"},
            {"Code": "ValidationError", "Message": "Stack with id other does not exist"},
            {"Code": "Throttling"},
        ):
            self.reject("HOLD_STACK_NOT_PROVEN_ABSENT",
                        lambda e: e["stack"]["response"].update(Error=error))
        self.reject("HOLD_STACK_NOT_PROVEN_ABSENT",
                    lambda e: e["stack"].update(response={"Stacks": [{"StackStatus": "REVIEW_IN_PROGRESS"}]}))

    def test_budget_denied_existing_or_wrong_http_status_never_proves_absence(self):
        for body in (
            {"Error": {"Code": "AccessDeniedException"}, "ResponseMetadata": {"HTTPStatusCode": 400}},
            {"Budget": {"BudgetName": APPROVED["budgetName"]}, "ResponseMetadata": {"HTTPStatusCode": 200}},
            {"Error": {"Code": "NotFoundException"}, "ResponseMetadata": {"HTTPStatusCode": 404}},
        ):
            self.reject("HOLD_BUDGET_NOT_PROVEN_ABSENT", lambda e: e["budget"].update(response=body))

    def test_tag_must_be_exact_unique_active_user_key_in_complete_response(self):
        correct = initial_evidence()["tags"]["response"]["CostAllocationTags"][0]
        for patch in (
            {"CostAllocationTags": []},
            {"CostAllocationTags": [correct, correct]},
            {"CostAllocationTags": [correct | {"TagKey": "Project"}]},
            {"CostAllocationTags": [correct | {"Status": "Inactive"}]},
            {"CostAllocationTags": [correct | {"Type": "AWSGenerated"}]},
            {"NextToken": "more"},
            {"ResponseMetadata": {"HTTPStatusCode": "200"}},
        ):
            self.reject("HOLD_TAG_NOT_PROVEN_ACTIVE", lambda e: e["tags"]["response"].update(patch))


class PreflightSource(unittest.TestCase):
    def fixture(self):
        evidence = initial_evidence()
        ident = evidence["identity"] | {"Arn": "synthetic-arn", "UserId": "synthetic-session"}
        rows = [ident, *(evidence[k]["response"] for k in ("stack", "budget", "tags")), dict(ident)]
        calls = []

        def read(service, region, operation, **params):
            value = rows[len(calls)]
            calls.append((service, region, operation, params))
            if isinstance(value, Exception):
                raise value
            return value

        return evidence["expected_account"], read, rows, calls

    def test_fixed_calls_and_public_verdict(self):
        account, read, _, calls = self.fixture()
        self.assertEqual(read_preflight(account, read), MATCH)
        self.assertEqual(calls, [
            ("sts", "ap-northeast-1", "GetCallerIdentity", {}),
            ("cloudformation", "ap-northeast-1", "DescribeStacks", {"StackName": STACK}),
            ("budgets", "us-east-1", "DescribeBudget",
             {"AccountId": account, "BudgetName": APPROVED["budgetName"]}),
            ("ce", "us-east-1", "ListCostAllocationTags", {"TagKeys": [TAG]}),
            ("sts", "ap-northeast-1", "GetCallerIdentity", {}),
        ])

    def test_wrong_account_stops_before_data_reads(self):
        account, read, rows, calls = self.fixture()
        rows[0] = rows[0] | {"Account": "222222222222"}
        with self.assertRaisesRegex(Hold, "^HOLD_IDENTITY$"):
            read_preflight(account, read)
        self.assertEqual(len(calls), 1)

    def test_changed_session_cannot_pass(self):
        account, read, rows, _ = self.fixture()
        rows[-1]["UserId"] = "other-session"
        with self.assertRaisesRegex(Hold, "^HOLD_IDENTITY_CHANGED$"):
            read_preflight(account, read)

    def test_transport_failure_is_redacted_and_stops(self):
        account, read, rows, calls = self.fixture()
        rows[1] = TimeoutError("private transport details")
        with self.assertRaisesRegex(Hold, "^HOLD_READ_TRANSPORT$"):
            read_preflight(account, read)
        self.assertEqual(len(calls), 2)

    def test_remote_denial_and_incomplete_tags_do_not_pass(self):
        for index, failure in (
            (1, {"Error": {"Code": "AccessDenied"}, "ResponseMetadata": {"HTTPStatusCode": 400}}),
            (3, {"NextToken": "more", "ResponseMetadata": {"HTTPStatusCode": 200}}),
        ):
            account, read, rows, _ = self.fixture()
            rows[index] = failure
            with self.subTest(index=index), self.assertRaises(Hold):
                read_preflight(account, read)


class MonitorInputCommand(unittest.TestCase):
    def invoke(self, value, expected):
        env = {} if value is None else {ENV_NAME: value}
        result = subprocess.run(
            [sys.executable, "-I", str(Path(__file__).with_name("monitor_input.py"))],
            env=env, text=True, capture_output=True, check=False,
        )
        self.assertEqual(result.stdout, expected + "\n")
        self.assertEqual(result.stderr, "")
        self.assertEqual(result.returncode, 0 if expected == FORMAT_OK else 1)

    def test_missing_and_empty_stop(self):
        self.invoke(None, MISSING)
        self.invoke("", MISSING)

    def test_supported_single_mailbox(self):
        self.invoke("notify+budget@alerts.example.invalid", FORMAT_OK)

    def test_invalid_input_is_not_echoed(self):
        for value in (
            " notify@example.invalid", "notify@example.invalid\n",
            "notify@example.invalid,other@example.invalid", "name <notify@example.invalid>",
            "notify@localhost", "notify@-bad.example.invalid", "notify@bad-.invalid",
            "notify@bad..invalid", "no..tify@example.invalid", "名@example.invalid",
            "a" * 65 + "@example.invalid", "a@" + "b" * 64 + ".invalid",
            "x" * 270 + "@example.invalid", "::warning::not-an-email",
        ):
            self.invoke(value, INVALID)


if __name__ == "__main__":
    unittest.main()
