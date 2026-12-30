from pathlib import Path
import unittest
from unittest.mock import patch

from account_preflight import Hold
import held_storage_cli as cli
import held_storage_scope_diagnostic as history
from test_stopped_storage_preview import ACCOUNT, GUID, ROOT, STACK, fixture


class Withheld(unittest.TestCase):
    def evidence(self):
        body, *_ = fixture()
        old_names = [history.candidate_name(candidate) for candidate in history.APPLY_HISTORY] + [cli.storage.CHANGE]
        fresh_name = f"{cli.storage.CHANGE}-99999999999-1"
        ids = {name: ROOT + f"changeSet/{name}/{GUID}" for name in (*old_names, fresh_name)}
        rows = [dict(ChangeSetName=name, ChangeSetId=ident, StackId=STACK, StackName=cli.storage.STACK,
                     Status="CREATE_COMPLETE", ExecutionStatus="AVAILABLE") for name, ident in ids.items()]

        def read(service, op, **kw):
            self.assertEqual((service, op, kw), ("cloudformation", "list-change-sets", {"StackName": STACK}))
            return {"Summaries": rows}

        def admit():
            return cli.prior_preview(read, None, ACCOUNT, STACK, body, ids[fresh_name], fresh_name)
        return rows, ids, old_names, admit

    def test_six_proven_old_candidates_only_and_not_current(self):
        rows, ids, old_names, admit = self.evidence()
        with patch.object(history, "_audit", side_effect=lambda c, *_:
                          ("TYPE_MISSING_OBSERVED_ONLY", (STACK, ids[history.candidate_name(c)]))) as audit, \
                patch.object(history, "_legacy", return_value=("LEGACY_OBSERVED_ONLY", (STACK, ids[old_names[-1]]))):
            self.assertEqual(admit(), {name: ids[name] for name in old_names})
            self.assertEqual(audit.call_count, 5)
            cases = [
                rows[:-1], rows + [rows[-1]], rows[:-1] + [rows[-2]],
                rows[:4] + rows[5:],  # the newest historical preview is missing
                rows[:-1] + [rows[-1] | {"ChangeSetName": "unknown"}],
                rows[:-1] + [rows[-1] | {"StackId": "other"}],
                rows[:-1] + [rows[-1] | {"ExecutionStatus": "EXECUTE_COMPLETE"}],
                rows[:-1] + [rows[-1] | {"IncludeNestedStacks": 0}],
                rows[:-1] + [rows[-1] | {"ChangeSetId": "other"}],
            ]
            original = rows[:]
            for case in cases:
                rows[:] = case
                with self.subTest(case=case), self.assertRaises(Hold):
                    admit()
            self.assertEqual(audit.call_count, 5)
            rows[:] = original
            rows[0]["ChangeSetId"] = "mismatched-arn"
            with self.assertRaisesRegex(Hold, "CLI_HISTORICAL_UNVERIFIED"):
                admit()

    def test_reviewed_latest_attempt_is_bound_but_original_diagnostic_stays_fixed(self):
        self.assertEqual(history.APPLY_HISTORY[:-2], history.CANDIDATES)
        latest = history.APPLY_HISTORY[-1]
        self.assertEqual((latest.run, latest.attempt, latest.head),
                         (52768585769, 1, "c34e4fc5626fc1326cc6339a743e3c83d8d9d633"))
        _, ids, names, admit = self.evidence()
        with patch.object(history, "_audit", side_effect=lambda c, *_:
                          ("AUDIT_NOT_VISIBLE", None) if c is latest else
                          ("OBSERVED_ONLY", (STACK, ids[history.candidate_name(c)]))), \
                patch.object(history, "_legacy") as legacy:
            with self.assertRaisesRegex(Hold, "CLI_HISTORICAL_UNVERIFIED"):
                admit()
            legacy.assert_not_called()

    def test_each_independent_audit_and_the_legacy_are_required(self):
        _, ids, names, admit = self.evidence()
        with patch.object(history, "_audit", return_value=("AUDIT_TYPE_NON_CREATE", None)), \
                patch.object(history, "_legacy") as legacy:
            with self.assertRaisesRegex(Hold, "CLI_HISTORICAL_UNVERIFIED"):
                admit()
            legacy.assert_not_called()
        with patch.object(history, "_audit", side_effect=lambda c, *_:
                          ("OBSERVED_ONLY", (STACK, ids[history.candidate_name(c)]))), \
                patch.object(history, "_legacy", return_value=("LEGACY_EVIDENCE_UNCONFIRMED", None)):
            with self.assertRaisesRegex(Hold, "CLI_HISTORICAL_UNVERIFIED"):
                admit()
        self.assertIn(cli.storage.CHANGE, names)

    def test_all_old_runs_are_rejected_before_github_or_aws_even_if_attempt_is_changed(self):
        for old in {history.legacy.RUN, *(c.run for c in history.APPLY_HISTORY)}:
            env = dict(EXPECTED_ACCOUNT=ACCOUNT, EXPECTED_TEMPLATE_SHA256="0" * 64,
                       STORAGE_APPROVAL="create-held-storage-only", GITHUB_RUN_ATTEMPT="1",
                       STORAGE_PREVIEW_RUN=str(old), STORAGE_PREVIEW_ATTEMPT="2")
            with self.subTest(old=old), patch.object(cli, "require_owner"), \
                    patch.object(Path, "read_bytes", return_value=b""), \
                    patch.object(cli.binding, "run_binding") as bind:
                with self.assertRaisesRegex(Hold, "CLI_HISTORICAL_NOT_EXECUTABLE"):
                    cli.run("apply", Path("/tmp"), env)
                bind.assert_not_called()
