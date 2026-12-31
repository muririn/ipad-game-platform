import unittest
from unittest.mock import patch

from check_stopped_runtime_ingest import check_stopped, template
from held_runtime_window import render_live_policy


class StoppedPreflightTest(unittest.TestCase):
    account = "111122223333"
    caller = "arn:aws:sts::111122223333:assumed-role/IndependentReadOnly/operator"
    digest = "a" * 64

    def fixture(self, *, account_ok=True, stable=True, canonical=True):
        calls = []
        def read(op, params):
            calls.append(op)
            return {"Account": self.account if account_ok else "222233334444", "Arn": self.caller}
        base = {"document": render_live_policy(template(), self.account) if canonical else {},
                "version": "v2"}
        snapshots = [{"observedPolicy": base}, {"observedPolicy": base | {"version": "v2" if stable else "v3"}}]
        return calls, read, snapshots

    def test_expected_identity_and_baseline_are_checked_on_both_sides(self):
        calls, read, snapshots = self.fixture()
        with patch("check_stopped_runtime_ingest.observe_latch", side_effect=snapshots) as latch, \
             patch("check_stopped_runtime_ingest.observe_runtime_bucket") as bucket:
            check_stopped(read, self.account, self.caller, self.digest)
            self.assertEqual(calls, ["GetCallerIdentity", "GetCallerIdentity"])
            self.assertEqual(latch.call_count, 2)
            bucket.assert_called_once_with(read, self.account, self.digest)

    def test_observer_holds_on_mismatch_window_or_concurrent_change(self):
        for opts in ({"account_ok": False}, {"stable": False}, {"canonical": False}):
            with self.subTest(opts=opts):
                _, read, snapshots = self.fixture(**opts)
                with patch("check_stopped_runtime_ingest.observe_latch", side_effect=snapshots), \
                     patch("check_stopped_runtime_ingest.observe_runtime_bucket"), self.assertRaises(ValueError):
                    check_stopped(read, self.account, self.caller, self.digest)

    def test_writer_cannot_be_the_observer(self):
        calls, read, _ = self.fixture()
        with self.assertRaises(ValueError):
            check_stopped(read, self.account, self.caller.replace("IndependentReadOnly", "ipad-game-runtime-ingest"),
                          self.digest)
        self.assertEqual(calls, [])


if __name__ == "__main__":
    unittest.main()
