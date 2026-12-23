from unittest import TestCase, main
from unittest.mock import Mock, patch

import account_preflight as guard
import held_storage_audit_cost as c

ACCOUNT = "123456789012"


def sample(rows=None):
    docs = {
        "get-caller-identity": {"Account": ACCOUNT,
            "Arn": f"arn:aws:sts::{ACCOUNT}:assumed-role/ipad-game-github-developer/{c.SESSION}"},
        "list-configuration-recorders": {"ConfigurationRecorderSummaries": []},
        "describe-trails": {"trailList": []},
        "list-event-data-stores": {"EventDataStores": []},
    }
    docs.update(rows or {})
    return Mock(side_effect=lambda _, service, op, *args: docs[op])


class CostMetadata(TestCase):
    def test_no_entries_does_not_claim_zero_cost(self):
        invoke, records = sample(), []
        self.assertEqual(c.check(ACCOUNT, invoke, records.append), "NO_RECORDING_PATHS_RETURNED_IN_SCOPE_COST_NOT_ATTESTED")
        self.assertEqual({x.args[0] for x in invoke.call_args_list}, {"ap-northeast-1", "us-east-1"})
        self.assertEqual(len(invoke.call_args_list), 7)

    def test_potential_and_paid_only_scope(self):
        secret = "mock-private-destination-value"
        rows = {"describe-trails": {"trailList": [{"CloudWatchLogsLogGroupArn": secret}]}}
        invoke, records = sample(rows), []
        self.assertEqual(c.check(ACCOUNT, invoke, records.append), "RECORDING_PATHS_PRESENT_COST_REVIEW_REQUIRED")
        self.assertNotIn(secret, " ".join(records))
        self.assertTrue(any("filterName=recordingScope,filterValue=PAID" in x.args for x in invoke.call_args_list))

    def test_truncated_and_invalid_are_never_absence(self):
        for field in ("NextToken", "nextToken", "ContinuationToken"):
            a = sample({"list-event-data-stores": {"EventDataStores": [], field: "more"}})
            self.assertEqual(c.check(ACCOUNT, a, lambda _: None), "HOLD_RECORDING_SCOPE_INCOMPLETE")
        a = sample({"describe-trails": {"trailList": [False]}})
        self.assertEqual(c.check(ACCOUNT, a, lambda _: None), "HOLD_RECORDING_SCOPE_INCOMPLETE")

    def test_wrong_session_and_mutation_fail_before_reads(self):
        m = sample({"get-caller-identity": {"Account": ACCOUNT, "Arn": "wrong"}})
        with self.assertRaises(guard.Hold):
            c.check(ACCOUNT, m, lambda _: None)
        self.assertEqual(m.call_count, 1)
        with patch.object(c.subprocess, "run") as invoke, self.assertRaisesRegex(guard.Hold, "READ_SCOPE"):
            c.invoke("ap-northeast-1", "cloudtrail", "start-logging")
        invoke.assert_not_called()


if __name__ == "__main__":
    main()
