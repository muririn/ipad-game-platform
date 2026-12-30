import copy
import json
from pathlib import Path
import unittest
from unittest.mock import patch

from account_preflight import Hold
import held_zip_readonly as z
from test_held_storage_readback import fixture as deployed
from test_stopped_storage_preview import ACCOUNT, STACK, fixture


class Observe(unittest.TestCase):
    def prepare(self):
        base, raw, manifest, pin = fixture()
        candidate = copy.deepcopy(base)
        candidate["Resources"].update({k: {"Type": v} for k, v in z.ADD.items()})
        responses = deployed()
        responses["get-template"] = {"StagesAvailable": ["Original"], "TemplateBody": json.dumps(base)}
        responses["get-caller-identity"] = {
            "Account": ACCOUNT, "Arn": f"arn:aws:sts::{ACCOUNT}:assumed-role/ipad-game-github-developer/{z.SESSION}"}
        return raw, manifest, pin, candidate, responses

    def run_fixture(self, raw, manifest, pin, candidate, responses, calls, repin=None):
        def read(svc, op, **kw):
            self.assertIn((svc, op), z.READS)
            calls.append((op, kw))
            return responses[op]
        with patch.object(z, "BASE", pin), patch.object(z, "NEXT", z.guard.digest(repin or candidate)):
            return z.observe(raw, manifest, json.dumps(candidate).encode(), ACCOUNT, read)

    def test_only_metadata_reads_and_complete_proof(self):
        raw, manifest, pin, candidate, responses = self.prepare()
        calls = []
        self.assertEqual(self.run_fixture(raw, manifest, pin, candidate, responses, calls),
                         "HELD_ZIP_READ_ONLY_VERIFIED_TWO_ADD_NO_APPLY")
        self.assertEqual([x for x in calls if x[0] == "get-template"], [
            ("get-template", {"StackName": STACK, "TemplateStage": "Original"})] * 2)

    def test_drift_and_inactive_stack_hold(self):
        for op, override in (
            ("get-caller-identity", {"Account": "000000000000", "Arn": "other"}),
            ("describe-stacks", {"Stacks": []}),
            ("get-template", {"StagesAvailable": ["Original"], "TemplateBody": "{}"}),
            ("list-stack-resources", {"StackResourceSummaries": []}),
            ("get-distribution", {"Distribution": {"Id": "invalid"}}),
        ):
            raw, manifest, pin, candidate, responses = self.prepare()
            with self.subTest(op=op), self.assertRaises((Hold, KeyError)):
                self.run_fixture(raw, manifest, pin, candidate, responses | {op: override}, [])

    def test_even_repinning_cannot_admit_extra_or_modified_resources(self):
        raw, manifest, pin, candidate, responses = self.prepare()
        for update in ("Delete", "Change", "Extra", "Output"):
            bad = copy.deepcopy(candidate)
            if update == "Delete":
                bad["Resources"].pop("Data")
            if update == "Change":
                bad["Resources"]["Cdn9963B1AD"]["Properties"]["DistributionConfig"]["Enabled"] = True
            if update == "Extra":
                bad["Resources"]["extra"] = {"Type": "AWS::S3::Bucket"}
            if update == "Output":
                bad["Outputs"]["Unexpected"] = {}
            calls = []
            with self.subTest(update=update), self.assertRaises(Hold):
                self.run_fixture(raw, manifest, pin, bad, responses, calls)
            self.assertEqual(calls, [])

    def test_workflow_can_only_read(self):
        root = Path(__file__).resolve().parents[2]
        workflow = (root / z.WORKFLOW).read_text()
        for bad in ("CreateChangeSet", "ExecuteChangeSet", "DeleteStack", "PutObject", "upload-artifact"):
            self.assertNotIn(bad, workflow)
        self.assertIn("github.run_attempt == '1'", workflow)
        self.assertLess(workflow.index(" offline "), workflow.index("configure-aws-credentials"))


if __name__ == "__main__":
    unittest.main()
