import unittest
from unittest.mock import Mock

from account_preflight import Hold
from held_storage_cli import AUDIT_WAIT_DELAYS, await_fresh_audit


class AuditWait(unittest.TestCase):
    def test_missing_event_only_waits_then_returns_one_attestation(self):
        bound = (1, 2)
        watch = Mock(return_value=bound)
        bind = Mock(side_effect=[Hold("FRESH_AUDIT_NOT_VISIBLE"), Hold("FRESH_AUDIT_NOT_VISIBLE"), ("S", "C")])
        sleep = Mock()
        self.assertEqual(await_fresh_audit(bind, watch, bound, sleep=sleep), ("S", "C"))
        self.assertEqual([c.args[0] for c in sleep.call_args_list], list(AUDIT_WAIT_DELAYS[:2]))
        self.assertEqual(watch.call_count, 3)

    def test_non_visibility_is_bounded_and_other_holds_never_repeat(self):
        watch = Mock(return_value=(1, 2))
        sleep = Mock()
        bind = Mock(side_effect=Hold("FRESH_AUDIT_NOT_VISIBLE"))
        with self.assertRaisesRegex(Hold, "FRESH_AUDIT_NOT_VISIBLE"):
            await_fresh_audit(bind, watch, (1, 2), sleep=sleep)
        self.assertEqual(bind.call_count, len(AUDIT_WAIT_DELAYS) + 1)
        self.assertEqual(sum(c.args[0] for c in sleep.call_args_list), 300)
        for reason in ("FRESH_AUDIT_DUPLICATE", "FRESH_AUDIT_SCOPE", "FRESH_AUDIT_INCOMPLETE",
                       "CLI_RESPONSE_UNCONFIRMED", "ORIGINAL_TEMPLATE_MISMATCH"):
            with self.subTest(reason=reason):
                bad, pause = Mock(side_effect=Hold(reason)), Mock()
                with self.assertRaisesRegex(Hold, reason):
                    await_fresh_audit(bad, watch, (1, 2), sleep=pause)
                bad.assert_called_once()
                pause.assert_not_called()

    def test_changed_main_or_expiry_prevents_second_aws_read(self):
        for result in (Hold("FRESH_RUN_WINDOW"), (1, 3)):
            watcher = Mock(side_effect=[(1, 2), result])
            bind = Mock(side_effect=Hold("FRESH_AUDIT_NOT_VISIBLE"))
            with self.assertRaises(Hold):
                await_fresh_audit(bind, watcher, (1, 2), sleep=Mock())
            bind.assert_called_once()
