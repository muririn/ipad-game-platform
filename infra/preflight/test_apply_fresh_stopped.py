import copy
import json
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import apply_fresh_stopped as fresh

ACCOUNT = "123456789012"
STACK = "exact-stack"
CHANGE = "exact-change"


def audit():
    p = fresh.preview
    return {
        "eventSource": "cloudformation.amazonaws.com", "eventName": "CreateChangeSet",
        "awsRegion": p.REGION, "recipientAccountId": ACCOUNT, "eventTime": fresh.START,
        "userIdentity": {"arn": f"arn:aws:sts::{ACCOUNT}:assumed-role/ipad-game-github-developer/{p.SESSION}"},
        "requestParameters": {"stackName": p.STACK, "changeSetName": p.CHANGE,
                              "clientToken": "stopped-" + p.DIGEST[:32]},
        "responseElements": {"id": CHANGE},
    }


def stub_audit(events, *, token=None):
    data = {"Events": [{"CloudTrailEvent": json.dumps(event)} for event in events]}
    if token:
        data["NextToken"] = token
    return Mock(return_value=SimpleNamespace(returncode=0, stdout=json.dumps(data), stderr=""))


class FreshBootstrap(unittest.TestCase):
    def test_exactly_one_logged_preview_is_required(self):
        for events, token, expected in (([audit()], None, True), ([], None, False),
                                        ([audit(), audit()], None, False), ([audit()], "more", False)):
            with self.subTest(expected=expected, count=len(events), token=token):
                self.assertIs(fresh.approved_audit(stub_audit(events, token=token), ACCOUNT, STACK, CHANGE), expected)

    def test_mismatch_and_denied_events_never_bind(self):
        for source, key, value in (
            (None, "eventTime", "2026-12-22T14:44:20Z"),
            (None, "recipientAccountId", "999999999999"),
            (None, "errorCode", "AccessDenied"),
            ("userIdentity", "arn", "other-session"),
            ("requestParameters", "changeSetType", "UPDATE"),
            ("requestParameters", "clientToken", "unreviewed"),
            ("responseElements", "id", "different-change"),
            ("responseElements", "stackId", "different-stack"),
        ):
            with self.subTest(key=key):
                event = copy.deepcopy(audit())
                target = event if source is None else event[source]
                target[key] = value
                self.assertFalse(fresh.approved_audit(stub_audit([event]), ACCOUNT, STACK, CHANGE))

    def exercise(self, *, approved=True, shape=True, absent=True, moved=False, accepted=True, readback=True):
        calls = []
        def invoke(*args):
            calls.append(args)
            return SimpleNamespace(returncode=0 if accepted else 1, stdout="", stderr="")
        bound = (STACK, {fresh.preview.CHANGE: CHANGE})
        second = ("different-stack", bound[1]) if moved else bound
        with (patch.object(fresh.preview, "review_placeholder", side_effect=[bound, second]),
              patch.object(fresh, "approved_audit", return_value=approved),
              patch.object(fresh, "check_change", return_value=shape),
              patch.object(fresh.old, "absence", return_value=absent),
              patch.object(fresh, "live_status", return_value="CREATE_COMPLETE"),
              patch.object(fresh.old, "stopped_readback", return_value=readback)):
            result = fresh.run_once(invoke, ACCOUNT, sleep=lambda _: None, emit=lambda _: None)
        return result, calls

    def test_recheck_failures_never_execute(self):
        for kwargs in ({"approved": False}, {"shape": False}, {"absent": False}, {"moved": True}):
            with self.subTest(kwargs=kwargs):
                result, calls = self.exercise(**kwargs)
                self.assertTrue(result.startswith("HOLD"))
                self.assertEqual(calls, [])

    def test_success_requires_stop_attachments_after_one_exact_execution(self):
        for kwargs, expected in (({}, "FRESH_BOOTSTRAP_STOPPED_VERIFIED"),
                                 ({"accepted": False}, "HOLD_EXECUTION_UNKNOWN_DO_NOT_RETRY"),
                                 ({"readback": False}, "HOLD_FRESH_STOPPED_READBACK")):
            with self.subTest(expected=expected):
                result, calls = self.exercise(**kwargs)
                self.assertEqual(result, expected)
                self.assertEqual(len(calls), 1)
                self.assertEqual(calls[0][:6], ("cloudformation", "execute-change-set",
                    "--stack-name", STACK, "--change-set-name", CHANGE))


if __name__ == "__main__":
    unittest.main()
