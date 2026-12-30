import json
import unittest

from account_preflight import Hold
import held_storage_cli as cli
from test_held_storage_binding import event_fixture, gh_fixture
from test_stopped_storage_preview import ACCOUNT, GUID, ROOT, STACK, fake, fixture

START, END = "2026-12-30T04:34:54Z", "2026-12-30T04:35:50Z"
NAME = f"{cli.storage.CHANGE}-{cli.WITHHELD_RUN}-1"
ID = f"{ROOT}changeSet/{NAME}/{GUID}"


class Withheld(unittest.TestCase):
    def test_historical_candidate_must_match_both_proofs(self):
        doc = gh_fixture() | dict(id=cli.WITHHELD_RUN, run_attempt=1, head_sha=cli.WITHHELD_HEAD,
                                   run_started_at=START, updated_at=END)
        event = event_fixture()
        event["eventTime"] = "2026-12-30T04:35:32Z"
        event["requestParameters"].update(clientToken=f"held-storage-{cli.WITHHELD_RUN}-1", changeSetName=NAME)
        event["responseElements"] = {"id": ID, "stackId": STACK}
        body, *_ = fixture()
        reports = fake(body)
        report = reports["describe-change-set"] | dict(ChangeSetId=ID, ChangeSetName=NAME,
                  CreationTime=event["eventTime"], OnStackFailure="DO_NOTHING")
        row = dict(ChangeSetName=NAME, ChangeSetId=ID)
        rows = [row]
        events = [{"CloudTrailEvent": json.dumps(event)}]
        def read(service, op, **kw):
            if op == "list-change-sets":
                return {"Summaries": rows}
            if op == "lookup-events":
                self.assertEqual((kw["StartTime"], kw["EndTime"]), (START, END))
                return {"Events": events}
            if op == "describe-change-set":
                self.assertEqual(kw["ChangeSetName"], ID)
                return report
            self.assertIn(op, ("get-template", "describe-stacks", "list-stack-resources"))
            return reports[op]
        def get(url):
            self.assertEqual(url, cli.WITHHELD_URL)
            return doc
        def proof():
            return cli.prior_preview(read, get, ACCOUNT, STACK, body, {})
        self.assertEqual(proof(), (ID,))
        rows.append(row)
        with self.assertRaisesRegex(Hold, "CLI_PREVIEW_INVENTORY"):
            proof()
        rows.pop()
        rows.clear()
        self.assertEqual(proof(), ())
        rows.append(row)
        for key, bad in (("run_attempt", 2), ("head_sha", "0" * 40), ("actor", {"id": 99})):
            original = doc[key]
            doc[key] = bad
            with self.assertRaisesRegex(Hold, "CLI_WITHHELD_PROVENANCE"):
                proof()
            doc[key] = original
        events.append(events[0])
        with self.assertRaisesRegex(Hold, "FRESH_AUDIT_DUPLICATE"):
            proof()
        events.pop()
        row["ChangeSetId"] = "unexpected"
        with self.assertRaisesRegex(Hold, "CLI_WITHHELD_TARGET"):
            proof()
        row["ChangeSetId"] = ID
        report["OnStackFailure"] = "DELETE"
        with self.assertRaisesRegex(Hold, "CLI_WITHHELD_FAILURE_MODE"):
            proof()
        report["OnStackFailure"] = "DO_NOTHING"
        reports["get-template"]["TemplateBody"] = "{}"
        with self.assertRaisesRegex(Hold, "ORIGINAL_TEMPLATE_MISMATCH"):
            proof()

    def test_withheld_run_cannot_be_selected_for_execution(self):
        from pathlib import Path
        from unittest.mock import patch

        env = dict(EXPECTED_ACCOUNT=ACCOUNT, EXPECTED_TEMPLATE_SHA256="0" * 64,
                   STORAGE_APPROVAL="create-held-storage-only", GITHUB_RUN_ATTEMPT="1",
                   STORAGE_PREVIEW_RUN=str(cli.WITHHELD_RUN), STORAGE_PREVIEW_ATTEMPT="1")
        with patch.object(cli, "require_owner"), patch.object(Path, "read_bytes", return_value=b""), \
                patch.object(cli.binding, "run_binding") as bind:
            with self.assertRaisesRegex(Hold, "CLI_WITHHELD_PREVIEW_NOT_EXECUTABLE"):
                cli.run("apply", Path("/tmp"), env)
            bind.assert_not_called()
