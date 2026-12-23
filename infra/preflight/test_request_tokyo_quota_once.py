from unittest import TestCase, main
from unittest.mock import Mock, patch
from subprocess import CompletedProcess

from account_preflight import Hold
import request_tokyo_quota_once as q


class RequestOnce(TestCase):
    def test_only_one_fixed_request_and_pending_is_not_applied(self):
        before = Mock(return_value="TOKYO_LAMBDA_QUOTA_HISTORY NO_TARGET_OR_OPEN_REQUEST_OBSERVED")
        after = Mock(return_value={"RequestedQuota": {"ServiceCode": "lambda", "QuotaCode": q.history.QUOTA_CODE,
                                                      "DesiredValue": 1001, "Status": "PENDING", "Id": "synthetic"}})
        self.assertEqual(q.run("123456789012", q.CONFIRMATION, before, after),
                         "TOKYO_LAMBDA_1001_REQUEST_RECEIVED_PENDING_NOT_APPLIED")
        before.assert_called_once_with("123456789012", session=q.SESSION)
        after.assert_called_once_with()
        self.assertEqual(q.WRITE[q.WRITE.index("--desired-value") + 1], "1001")
        self.assertEqual(q.WRITE[q.WRITE.index("--region") + 1], "ap-northeast-1")

    def test_definite_denial_is_not_retried(self):
        with patch.object(q.subprocess, "run", return_value=CompletedProcess([], 254, "",
                           '{"Code":"AccessDeniedException","Message":"not printable"}')) as command:
            with self.assertRaisesRegex(Hold, "DENIED_DO_NOT_RETRY"):
                q.submit()
            command.assert_called_once()
            self.assertEqual(command.call_args.kwargs["env"]["AWS_MAX_ATTEMPTS"], "1")

    def test_bad_confirmation_and_any_existing_history_block_request(self):
        before, after = Mock(), Mock()
        with self.assertRaisesRegex(Hold, "OWNER_SCOPE"):
            q.run("123456789012", "1000", before, after)
        before.assert_not_called()
        for state in ("ALREADY_AT_OR_ABOVE_TARGET", "OTHER_REQUEST_OPEN", "TARGET_HISTORICAL_CLOSED", "TARGET_OPEN"):
            before.return_value = "TOKYO_LAMBDA_QUOTA_HISTORY " + state
            self.assertTrue(q.run("123456789012", q.CONFIRMATION, before, after).startswith("HOLD"))
        after.assert_not_called()

    def test_mismatched_receipt_is_not_success(self):
        before = Mock(return_value="TOKYO_LAMBDA_QUOTA_HISTORY NO_TARGET_OR_OPEN_REQUEST_OBSERVED")
        request = Mock(return_value={"RequestedQuota": {"ServiceCode": "lambda", "QuotaCode": q.history.QUOTA_CODE,
                              "DesiredValue": 1000, "Status": "APPROVED", "Id": "synthetic"}})
        with self.assertRaisesRegex(Hold, "QUOTA_REQUEST_RECEIPT_UNCONFIRMED"):
            q.run("123456789012", q.CONFIRMATION, before, request)
        request.assert_called_once_with()


if __name__ == "__main__":
    main()
