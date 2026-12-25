import copy
import json
import unittest
from unittest.mock import patch

from account_preflight import Hold
import test_historical_held_storage_audit as data
from test_stopped_storage_preview import GUID, ROOT, STACK, fake, fixture
import historical_held_storage_reconcile as recovery
import stopped_storage_preview as storage


class HistoricalReconcile(unittest.TestCase):
    def check(self, mutate=lambda doc, responses: None):
        doc, env, basic_read, _ = data.HistoricalAudit().fixture(1, None)
        body, raw, manifest, pin = fixture()
        responses = fake(body)
        name = f"{storage.CHANGE}-{recovery.historical.RUN}-{recovery.historical.ATTEMPT}"
        change = ROOT + f"changeSet/{name}/{GUID}"
        inventory = dict(ChangeSetName=name, ChangeSetId=change, StackId=STACK, StackName=storage.STACK,
                         Status="CREATE_COMPLETE", ExecutionStatus="AVAILABLE")
        responses["list-change-sets"] = {"Summaries": [inventory]}
        mutate(doc, responses)
        calls = []

        def read(service, operation, **params):
            calls.append(operation)
            if operation in ("lookup-events", "describe-change-set"):
                response = basic_read(service, operation, **params)
                if operation == "lookup-events":
                    event = json.loads(response["Events"][0]["CloudTrailEvent"])
                    del event["requestParameters"]["changeSetType"]
                    response["Events"][0]["CloudTrailEvent"] = json.dumps(event)
                return response
            self.assertEqual(service, "cloudformation")
            expected = {"StackName": STACK}
            if operation == "get-template":
                expected.update(ChangeSetName=change, TemplateStage="Original")
            self.assertEqual(params, expected)
            return responses[operation]

        try:
            with patch.object(recovery, "ORIGINAL_SHA256", pin):
                return recovery.reconcile(env, get=lambda *_: doc, read=read,
                                          raw=raw, manifest=manifest)
        finally:
            self.calls = calls

    def test_read_only_positive_evidence_is_not_apply_permission(self):
        self.assertEqual(self.check(), recovery.OBSERVED_ONLY)
        self.assertEqual(self.calls, ["lookup-events", "describe-change-set", "get-template",
                                      "describe-stacks", "list-stack-resources", "list-change-sets"])

    def test_wrong_local_artifact_never_reaches_any_adapter(self):
        _, raw, manifest, _ = fixture()
        _, env, read, calls = data.HistoricalAudit().fixture(1, None)
        with self.assertRaisesRegex(Hold, "CANDIDATE_DIGEST"):
            recovery.reconcile(env, get=lambda *_: self.fail("GitHub reached"), read=read,
                               raw=raw, manifest=manifest)
        self.assertEqual(calls, [])

    def test_stale_or_other_source_never_reaches_aws(self):
        with self.assertRaisesRegex(Hold, "HISTORICAL_PROVENANCE"):
            self.check(lambda doc, _: doc.update(head_sha="b"*40))
        self.assertEqual(self.calls, [])

    def test_original_mismatch_or_live_stack_never_reaches_inventory(self):
        for op, mutation in (
            ("get-template", {"TemplateBody": "{}"}),
            ("get-template", {"StagesAvailable": ["Processed"]}),
            ("describe-stacks", {"NextToken": "unread"}),
            ("list-stack-resources", {"StackResourceSummaries": [{}]}),
        ):
            with self.subTest(op=op, mutation=mutation), self.assertRaises(Hold):
                self.check(lambda _, rs: rs[op].update(mutation))
            self.assertNotIn("list-change-sets", self.calls)

    def test_partial_duplicate_or_other_candidate_holds(self):
        def change_inventory(rows, mode):
            first = rows["Summaries"][0]
            if mode == "page":
                rows["NextToken"] = "unread"
            elif mode == "duplicate":
                rows["Summaries"].append(copy.copy(first))
            elif mode == "other":
                rows["Summaries"].append(first | {"ChangeSetId": ROOT + "changeSet/unknown/" + GUID})
            elif mode == "missing":
                rows["Summaries"] = []
            elif mode == "invalid":
                rows["Summaries"] = [{}]
            else:
                first["ExecutionStatus"] = "EXECUTE_IN_PROGRESS"

        for mode, reason in (
            ("page", "INVENTORY_PAGE_INCOMPLETE"), ("duplicate", "INVENTORY_DUPLICATE"),
            ("other", "INVENTORY_ADDITIONAL_CANDIDATE"), ("missing", "INVENTORY_TARGET_MISSING"),
            ("invalid", "INVENTORY_RESPONSE_INVALID"), ("executing", "INVENTORY_STATE_MISMATCH"),
        ):
            with self.subTest(mode=mode), self.assertRaisesRegex(Hold, f"^{reason}$"):
                self.check(lambda _, rs: change_inventory(rs["list-change-sets"], mode))
            self.assertEqual(self.calls[-1], "list-change-sets")


if __name__ == "__main__":
    unittest.main()
