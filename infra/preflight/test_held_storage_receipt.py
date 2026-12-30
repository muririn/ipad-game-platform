import copy
import json
import unittest

import account_preflight as guard
import held_storage_receipt as receipt
from test_stopped_storage_preview import ACCOUNT, GUID, ROOT, STACK, fixture


def evidence():
    _, raw, manifest, pin = fixture()
    run, attempt = 777, 1
    name = f"{receipt.storage.CHANGE}-{run}-{attempt}"
    return dict(head="a" * 40, run=run, attempt=attempt, account=ACCOUNT,
                raw=raw, manifest=manifest, pin=pin,
                request=dict(StackName=STACK, ChangeSetName=name, ChangeSetType="CREATE",
                             TemplateBody=raw.decode(), ClientToken=f"held-storage-{run}-{attempt}",
                             IncludeNestedStacks=False, ImportExistingResources=False,
                             OnStackFailure="DO_NOTHING"),
                response=dict(Id=f"{ROOT}changeSet/{name}/{GUID}", StackId=STACK))


class Receipt(unittest.TestCase):
    def test_canonical_bytes_are_deterministic_and_redacted(self):
        obs = evidence()
        raw = receipt.make_receipt(**obs)
        obs["request"] = dict(reversed(list(obs["request"].items())))
        self.assertEqual(raw, receipt.make_receipt(**obs))
        receipt.verify_receipt(raw, **obs)
        self.assertNotIn(ACCOUNT.encode(), raw)
        self.assertNotIn(GUID.encode(), raw)
        self.assertNotIn(b"TemplateBody", raw)
        self.assertNotIn(b"held-storage-777", raw)
        self.assertEqual(json.loads(raw)["operation"], "CREATE")

    def test_checks_actually_sent_operation_options(self):
        for key, value in (("ChangeSetType", "UPDATE"), ("ChangeSetType", "IMPORT"),
                           ("IncludeNestedStacks", 0), ("ImportExistingResources", True),
                           ("OnStackFailure", "ROLLBACK"), ("RoleARN", ""),
                           ("TemplateBody", "{}"), ("ClientToken", "wrong"),
                           ("ChangeSetName", "incorrect"), ("StackName", "other")):
            obs = evidence()
            obs["request"][key] = value
            with self.subTest(key=key, value=value), self.assertRaises(guard.Hold):
                receipt.make_receipt(**obs)

    def test_rejects_extra_or_conflicting_returned_identity(self):
        for key, value in (("other", "hidden"), ("Id", "unknown"), ("StackId", "unknown")):
            obs = evidence()
            obs["response"][key] = value
            with self.subTest(key=key), self.assertRaises(guard.Hold):
                receipt.make_receipt(**obs)

    def test_exact_response_uuid_and_request_target_are_bound(self):
        obs = evidence()
        raw = receipt.make_receipt(**obs)
        for field, key, value in (("response", "Id", obs["response"]["Id"][:-1] + ("f" if GUID[-1] != "f" else "e")),
                                  ("request", "StackName", receipt.storage.STACK)):
            changed = copy.deepcopy(obs)
            changed[field][key] = value
            self.assertNotEqual(raw, receipt.make_receipt(**changed))
            with self.subTest(key=key), self.assertRaises(guard.Hold):
                receipt.verify_receipt(raw, **changed)

    def test_receipt_replay_and_uncanonical_contents_are_rejected(self):
        obs = evidence()
        raw = receipt.make_receipt(**obs)
        for wrong in (b"", raw + b"\n", raw[:-1] + b',"operation":"CREATE"}', raw.replace(b"CREATE", b"UPDATE"),
                      b" " * (receipt.MAX_RECEIPT + 1), raw.decode()):
            with self.subTest(wrong=wrong), self.assertRaises(guard.Hold):
                receipt.verify_receipt(wrong, **obs)
        for patch in (dict(head="b" * 40), dict(run=778), dict(attempt=2), dict(run=True), dict(account="123")):
            with self.subTest(patch=patch), self.assertRaises(guard.Hold):
                receipt.verify_receipt(raw, **(obs | patch))

    def test_template_input_remains_pinned(self):
        obs = evidence()
        raw = receipt.make_receipt(**obs)
        with self.assertRaises(guard.Hold):
            receipt.verify_receipt(raw, **(obs | dict(pin="f" * 64)))


if __name__ == "__main__":
    unittest.main()
