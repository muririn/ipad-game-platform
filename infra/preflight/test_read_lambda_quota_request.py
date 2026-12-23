from unittest import TestCase, main
from unittest.mock import Mock, patch

from account_preflight import Hold
import read_lambda_quota_request as r

ACCOUNT = "123456789012"
CODE = r.QUOTA_CODE


def fixture(rows=(), *, quota=10, global_quota=False, next_token=None):
    caller = {"Account": ACCOUNT, "Arn": f"arn:aws:sts::{ACCOUNT}:assumed-role/ipad-game-github-developer/{r.SESSION}",
              "UserId": "synthetic"}
    quota_doc = {"QuotaName": "Concurrent executions", "ServiceCode": "lambda", "QuotaCode": CODE,
                 "QuotaArn": f"arn:aws:servicequotas:{r.REGION}:{ACCOUNT}:lambda/{CODE}",
                 "GlobalQuota": global_quota, "QuotaAppliedAtLevel": "ACCOUNT", "Value": quota, "Adjustable": True}
    hist = {"RequestedQuotas": [{"ServiceCode": "lambda", "QuotaCode": CODE,
                                "Status": s, "DesiredValue": val} for s, val in rows], "NextToken": next_token}
    return Mock(side_effect=[caller, {"Quota": quota_doc}, hist, caller])


class QuotaRequestRead(TestCase):
    def test_request_states(self):
        for rows, wanted in [
            ([], "NO_TARGET_OR_OPEN_REQUEST_OBSERVED"),
            ([("PENDING", 1001)], "TARGET_OPEN"),
            ([("CASE_OPENED", 1200)], "OTHER_REQUEST_OPEN"),
            ([("APPROVED", 1001)], "TARGET_HISTORY_APPROVED_NOT_REFLECTED"),
            ([("DENIED", 1001)], "TARGET_HISTORICAL_CLOSED"),
        ]:
            with self.subTest(wanted=wanted):
                aws = fixture(rows)
                self.assertEqual(r.observe(ACCOUNT, aws), "TOKYO_LAMBDA_QUOTA_HISTORY " + wanted)
                self.assertIn(CODE, aws.call_args_list[2].args)
                self.assertEqual(aws.call_count, 4)

    def test_already_at_target_and_bad_scope(self):
        self.assertTrue(r.observe(ACCOUNT, fixture(quota=1001)).endswith("ALREADY_AT_OR_ABOVE_TARGET"))
        for aws in (fixture(global_quota=True), fixture(next_token="opaque"), fixture([("UNKNOWN", 1001)]),
                    fixture([("PENDING", float("inf"))]), fixture(quota=True)):
            with self.assertRaises(Hold):
                r.observe(ACCOUNT, aws)

    def test_service_quota_is_direct_and_incomplete_history_is_distinct(self):
        aws = fixture(next_token="not-the-end")
        phases = []
        with self.assertRaisesRegex(Hold, "QUOTA_HISTORY_PAGES_INCOMPLETE"):
            r.observe(ACCOUNT, aws, phases.append)
        self.assertEqual(phases, ["TOKYO_LAMBDA_QUOTA_CURRENT_SCOPE_CONFIRMED"])
        self.assertEqual(aws.call_args_list[1].args,
                         ("service-quotas", "get-service-quota", "--service-code", "lambda", "--quota-code", CODE))
        auth = Mock(side_effect=[fixture().side_effect.__next__(), Hold("QUOTA_READ_UNCONFIRMED")])
        with self.assertRaisesRegex(Hold, "QUOTA_CURRENT_READ_UNCONFIRMED"):
            r.observe(ACCOUNT, auth)

    def test_does_not_submit(self):
        with patch.object(r.subprocess, "run") as request, self.assertRaisesRegex(Hold, "READ_SCOPE"):
            r.invoke("service-quotas", "request-service-quota-increase")
        request.assert_not_called()


if __name__ == "__main__":
    main()
