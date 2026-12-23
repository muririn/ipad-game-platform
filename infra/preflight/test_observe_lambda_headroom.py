from datetime import datetime, timedelta, timezone
from unittest import TestCase, main
from unittest.mock import Mock, patch

from account_preflight import Hold
import observe_lambda_headroom as q

ACCOUNT = "123456789012"
NOW = datetime(2026, 12, 24, tzinfo=timezone.utc)


def caller():
    return {"Account": ACCOUNT, "Arn": f"arn:aws:sts::{ACCOUNT}:assumed-role/ipad-game-github-developer/{q.SESSION}",
            "UserId": "SYNTHETIC:stable"}


def fixture(total=1000, free=103):
    who = caller()
    return Mock(side_effect=[who, {"AccountLimit": {"ConcurrentExecutions": total,
                                                  "UnreservedConcurrentExecutions": free}}, who])


class Observe(TestCase):
    def test_operational_scenarios_using_observed_unreserved_not_quota(self):
        m = fixture()
        rows = q.observe(ACCOUNT, invoke=m, now=lambda: NOW)
        self.assertEqual([c.args for c in m.call_args_list], [("sts", "get-caller-identity"),
            ("lambda", "get-account-settings"), ("sts", "get-caller-identity")])
        self.assertIn("TOKYO_QUOTA_TARGET BELOW_1001", rows)
        self.assertIn("TOKYO_HEADROOM HELD_0 PASSES_GENERAL_FLOOR", rows)
        self.assertIn("TOKYO_HEADROOM RUNTIME_WITH_STOP_5 BELOW_GENERAL_FLOOR_OR_NEEDS_SCOPED_EVIDENCE", rows)
        self.assertNotIn(ACCOUNT, " ".join(rows))

    def test_boundary_target_and_required_stop_slot(self):
        rows = q.observe(ACCOUNT, invoke=fixture(1001, 104), now=lambda: NOW)
        self.assertIn("TOKYO_QUOTA_TARGET AT_OR_ABOVE_1001", rows)
        self.assertIn("TOKYO_HEADROOM RUNTIME_4 PASSES_GENERAL_FLOOR", rows)
        self.assertIn("TOKYO_HEADROOM RUNTIME_WITH_STOP_5 BELOW_GENERAL_FLOOR_OR_NEEDS_SCOPED_EVIDENCE", rows)

    def test_caller_drift_and_unverified_small_floor(self):
        first = caller()
        m = Mock(side_effect=[first, {"AccountLimit": {}}, first | {"UserId": "different"}])
        with self.assertRaisesRegex(Hold, "CALLER_DRIFT"):
            q.observe(ACCOUNT, invoke=m, now=lambda: NOW)
        rows = q.observe(ACCOUNT, invoke=fixture(10, 10), now=lambda: NOW)
        self.assertIn("TOKYO_HEADROOM HELD_0 BELOW_GENERAL_FLOOR_OR_NEEDS_SCOPED_EVIDENCE", rows)

    def test_bad_values_and_expired_observation_hold(self):
        with self.assertRaisesRegex(Hold, "INVALID_LIMITS"):
            q.observe(ACCOUNT, invoke=fixture(1000, 1001), now=lambda: NOW)
        with self.assertRaisesRegex(Hold, "OBSERVATION_INTERVAL"):
            q.observe(ACCOUNT, invoke=fixture(), now=Mock(side_effect=[NOW, NOW + timedelta(seconds=301)]))

    def test_no_quota_changes(self):
        with patch.object(q.subprocess, "run") as command, self.assertRaisesRegex(Hold, "READ_SCOPE"):
            q.aws("lambda", "put-function-concurrency")
        command.assert_not_called()


if __name__ == "__main__":
    main()
