import json
import unittest
from unittest.mock import patch

import held_storage_scope_diagnostic as diagnostic
from test_held_storage_binding import event_fixture, gh_fixture
from test_stopped_storage_preview import ACCOUNT, GUID, ROOT, STACK, fake, fixture


class Diagnostic(unittest.TestCase):
    def evidence(self, *, problem=None):
        body, raw, manifest, pin = fixture()
        documents, events, reports, rows, windows, calls = {}, {}, {}, [], {}, []
        for c in diagnostic.CANDIDATES:
            name = diagnostic.candidate_name(c)
            ident = f"{ROOT}changeSet/{name}/{GUID}"
            timestamp = c.minimum
            url = f"{diagnostic.binding.API}/actions/runs/{c.run}/attempts/{c.attempt}"
            documents[url] = gh_fixture() | dict(id=c.run, run_attempt=c.attempt, head_sha=c.head,
                                                 run_started_at=c.minimum, updated_at=c.maximum)
            event = event_fixture()
            event["eventTime"] = timestamp
            event["requestParameters"].update(clientToken=f"held-storage-{c.run}-{c.attempt}", changeSetName=name)
            event["responseElements"] = {"id": ident, "stackId": STACK}
            windows[c.minimum] = (c.label, c.maximum)
            events[c.label] = [event]
            reports[ident] = fake(body)["describe-change-set"] | dict(ChangeSetId=ident, ChangeSetName=name,
                              CreationTime=timestamp, OnStackFailure="DO_NOTHING")
            rows.append(dict(ChangeSetName=name, ChangeSetId=ident, StackId=STACK, StackName=diagnostic.storage.STACK,
                             Status="CREATE_COMPLETE", ExecutionStatus="AVAILABLE"))
            if problem == (c.label, "type"):
                del event["requestParameters"]["changeSetType"]
            elif problem == (c.label, "type-alternate"):
                event["requestParameters"]["ChangeSetType"] = event["requestParameters"].pop("changeSetType")
            elif problem == (c.label, "type-invalid"):
                event["requestParameters"]["changeSetType"] = "private-invalid-value"
            elif problem == (c.label, "type-conflict"):
                event["requestParameters"]["ChangeSetType"] = "UPDATE"
            elif problem == (c.label, "type-update"):
                event["requestParameters"]["changeSetType"] = "UPDATE"
            elif problem == (c.label, "type-import"):
                event["requestParameters"]["changeSetType"] = "IMPORT"
            elif problem == (c.label, "event"):
                event["recipientAccountId"] = "999999999999"
            elif problem == (c.label, "missing"):
                events[c.label].clear()
            elif problem == (c.label, "duplicate"):
                events[c.label].append(event)
            elif problem == (c.label, "bad-window"):
                documents[url]["run_started_at"] = "2026-01-01T00:00:00Z"
        old = diagnostic.legacy
        name = diagnostic.storage.CHANGE
        ident = f"{ROOT}changeSet/{name}/{GUID}"
        documents[old.URL] = gh_fixture() | dict(id=old.RUN, run_attempt=old.ATTEMPT, head_sha=old.SOURCE_SHA,
                                                 workflow_id=old.WORKFLOW, path=old.SOURCE_PATH)
        event = event_fixture()
        event["eventTime"] = old.START
        event["requestParameters"].update(clientToken=f"held-storage-{old.RUN}-{old.ATTEMPT}", changeSetName=name,
                                          stackName=diagnostic.storage.STACK)
        if problem == "legacy-conflict":
            event["requestParameters"]["ChangeSetType"] = "UPDATE"
        event["responseElements"] = {"id": ident, "stackId": STACK}
        events["LEGACY"] = [event]
        windows[old.START] = ("LEGACY", old.END)
        reports[ident] = fake(body)["describe-change-set"] | dict(ChangeSetId=ident, ChangeSetName=name,
                         CreationTime=old.START)
        if problem != "legacy-absent":
            rows.append(dict(ChangeSetName=name, ChangeSetId=ident, StackId=STACK, StackName=diagnostic.storage.STACK,
                             Status="CREATE_COMPLETE", ExecutionStatus="AVAILABLE"))
        if problem == "legacy-other-id":
            rows[-1]["ChangeSetId"] = rows[-1]["ChangeSetId"][:-1] + "e"
        if problem == "legacy-executed":
            rows[-1]["ExecutionStatus"] = "EXECUTE_COMPLETE"
        if problem == "unknown":
            rows.append(dict(ChangeSetName="unrelated-private-name", ChangeSetId="secret-id", StackId=STACK))
        if problem == "duplicate-inventory":
            rows.append(rows[0])
        fixed = fake(body)

        def get(url):
            self.assertIn(url, documents)
            if problem == "github-unavailable" and "/52700654582/" in url:
                raise RuntimeError("private details")
            return documents[url]

        def read(service, action, **args):
            calls.append((service, action))
            self.assertIn((service, action), diagnostic.AWS_READS)
            if action == "lookup-events":
                label, end = windows[args["StartTime"]]
                self.assertEqual(args["EndTime"], end)
                if problem == "aws-unavailable" and label == "WITHHELD":
                    raise RuntimeError("private-arn")
                return {"Events": [{"CloudTrailEvent": json.dumps(row)} for row in events[label]]}
            if action == "describe-change-set":
                return reports[args["ChangeSetName"]]
            if action == "list-change-sets":
                self.assertEqual(args["StackName"], STACK)
                return {"Summaries": rows}
            return fixed[action]

        with patch.object(diagnostic, "TEMPLATE_SHA", pin):
            result = diagnostic.diagnose(raw, manifest, ACCOUNT, get, read)
        self.assertNotIn(ACCOUNT, repr(result))
        self.assertNotIn("private", repr(result))
        self.assertTrue(calls)
        return dict(result)

    def test_all_pinned_observations_are_diagnostic_only(self):
        self.assertEqual(self.evidence(), {
            "FRESH": "OBSERVED_ONLY", "WITHHELD": "OBSERVED_ONLY", "OLDER": "OBSERVED_ONLY",
            "LEGACY": "LEGACY_OBSERVED_ONLY", "INVENTORY": "INVENTORY_OBSERVED_ONLY",
        })

    def test_candidate_failures_are_distinct_and_do_not_hide_others(self):
        for issue, label, result in (
            (("FRESH", "type"), "FRESH", "TYPE_MISSING_OBSERVED_ONLY"),
            (("WITHHELD", "type"), "WITHHELD", "TYPE_MISSING_OBSERVED_ONLY"),
            (("OLDER", "type"), "OLDER", "TYPE_MISSING_OBSERVED_ONLY"),
            (("OLDER", "event"), "OLDER", "AUDIT_EVENT"),
            (("FRESH", "missing"), "FRESH", "AUDIT_NOT_VISIBLE"),
            (("WITHHELD", "duplicate"), "WITHHELD", "AUDIT_DUPLICATE"),
            (("FRESH", "bad-window"), "FRESH", "GITHUB_WINDOW_MISMATCH"),
            ("github-unavailable", "FRESH", "GITHUB_READ_FAILED"),
            ("aws-unavailable", "WITHHELD", "AWS_READ_FAILED"),
        ):
            with self.subTest(issue=issue):
                actual = self.evidence(problem=issue)
                self.assertEqual(actual[label], result)
                self.assertTrue(all(actual[k] == "OBSERVED_ONLY" for k in ("FRESH", "WITHHELD", "OLDER")
                                    if k != label))
                self.assertEqual(actual["INVENTORY"], "INVENTORY_OBSERVED_ONLY" if result == "TYPE_MISSING_OBSERVED_ONLY"
                                 else "INVENTORY_UNVERIFIED")

    def test_strict_candidates_distinguish_type_variants_without_proving_inventory(self):
        for label in ("FRESH", "WITHHELD"):
            for variant, expected in (
                ("type-alternate", "TYPE_ALTERNATE_OBSERVED_ONLY"),
                ("type-invalid", "AUDIT_TYPE_INVALID"),
                ("type-conflict", "AUDIT_TYPE_CONFLICT"),
                ("type-update", "AUDIT_TYPE_NON_CREATE"),
                ("type-import", "AUDIT_TYPE_NON_CREATE"),
            ):
                with self.subTest(label=label, variant=variant):
                    actual = self.evidence(problem=(label, variant))
                    self.assertEqual(actual[label], expected)
                    self.assertEqual(actual["INVENTORY"], "INVENTORY_OBSERVED_ONLY" if variant == "type-alternate"
                                     else "INVENTORY_UNVERIFIED")

    def test_legacy_binding_cannot_be_inferred_from_listed_name(self):
        for problem, expected in (("legacy-absent", "INVENTORY_UNVERIFIED"),
                                  ("legacy-other-id", "INVENTORY_MISMATCH"),
                                  ("legacy-executed", "INVENTORY_STATE_MISMATCH"),
                                  ("legacy-conflict", "INVENTORY_UNVERIFIED")):
            with self.subTest(problem=problem):
                self.assertEqual(self.evidence(problem=problem)["INVENTORY"], expected)

    def test_unrecognized_or_duplicate_inventory_is_never_silently_ignored(self):
        self.assertEqual(self.evidence(problem="unknown")["INVENTORY"], "OUTSIDE_DIAGNOSTIC_SCOPE")
        self.assertEqual(self.evidence(problem="duplicate-inventory")["INVENTORY"], "INVENTORY_DUPLICATE")

    def test_unpinned_inputs_cannot_reach_adapters(self):
        with patch.object(diagnostic.binding, "preview_provenance") as reach:
            self.assertEqual(diagnostic.diagnose(b"{}", b"{}", ACCOUNT, None, None),
                             (("INPUT", "PINNED_TEMPLATE_UNVERIFIED"),))
            reach.assert_not_called()
