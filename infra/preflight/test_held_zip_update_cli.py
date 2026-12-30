"""No live AWS or GitHub calls."""
from copy import deepcopy
import hashlib
import json
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from account_preflight import Hold
import held_zip_update_cli as cli
import held_zip_update_evidence as evidence
import held_zip_readonly as plan
import stopped_storage_preview as storage
from test_stopped_storage_preview import ACCOUNT, STACK, fixture


class Transport(unittest.TestCase):
    NAME = "held-zip-artifacts-v1-123-1"
    CHANGE = (f"arn:aws:cloudformation:{storage.REGION}:{ACCOUNT}:changeSet/{NAME}/"
              "11111111-2222-3333-4444-555555555555")

    def cmd(self, lane, service, op, **kwargs):
        return cli.command(ACCOUNT, self.NAME, STACK, lane, service, op, kwargs)

    def test_fixed_region_and_exact_change_set(self):
        argv = self.cmd("execute", "cloudformation", "execute-change-set",
                        StackName=STACK, ChangeSetName=self.CHANGE)
        self.assertEqual(argv[:3], ["aws", "--region", storage.REGION])
        self.assertIn("--no-paginate", argv)
        with self.assertRaisesRegex(Hold, "ZIP_CLI_CHANGE_SET"):
            self.cmd("execute", "cloudformation", "execute-change-set",
                     StackName=STACK, ChangeSetName=self.CHANGE.replace(self.NAME, "other"))

    def test_read_cannot_write_and_no_delete_lane(self):
        with self.assertRaisesRegex(Hold, "ZIP_CLI_OPERATION"):
            self.cmd("read", "cloudformation", "execute-change-set", StackName=STACK)
        with self.assertRaisesRegex(Hold, "ZIP_CLI_OPERATION"):
            self.cmd("execute", "cloudformation", "delete-stack", StackName=STACK)

    def test_stack_and_bucket_are_scoped(self):
        with self.assertRaisesRegex(Hold, "ZIP_CLI_STACK"):
            self.cmd("read", "cloudformation", "describe-stacks", StackName="other")
        with self.assertRaisesRegex(Hold, "ZIP_CLI_BUCKET"):
            self.cmd("read", "s3api", "get-bucket-policy", Bucket=evidence.bucket_name(ACCOUNT),
                     ExpectedBucketOwner="999999999999")


class Baseline(unittest.TestCase):
    def test_pinned_formatted_file_compares_with_live_json_before_first_write(self):
        base, _, manifest, _ = fixture()
        raw = (json.dumps(base, indent=2, sort_keys=True) + "\n").encode()
        byte_pin = hashlib.sha256(raw).hexdigest()
        self.assertNotEqual(byte_pin, cli.guard.digest(base))
        manifest = json.dumps(json.loads(manifest) | {"templateSha256": byte_pin}).encode()
        candidate = deepcopy(base)
        candidate["Resources"].update({name: {"Type": kind} for name, kind in plan.ADD.items()})
        pinned_sha = "b" * 40
        env = {
            "EXPECTED_ACCOUNT": ACCOUNT, "GITHUB_SHA": pinned_sha,
            "GITHUB_WORKFLOW_SHA": pinned_sha,
            "GITHUB_WORKFLOW_REF": f"{cli.cli.CANONICAL}/{cli.WORKFLOW}@refs/heads/main",
            "ZIP_APPROVED_HEAD": pinned_sha, "ZIP_APPROVED_SCOPE": "add-held-zip-only",
            "GITHUB_RUN_ID": "123", "GITHUB_RUN_ATTEMPT": "1",
        }
        for response, matches in ((json.dumps(base, indent=4), True), (base, True),
                                  (base | {"Outputs": {}}, False)):
            calls = []
            def transport(argv, **_options):
                operation = argv[-3]
                calls.append(operation)
                if operation == "create-change-set":
                    raise Hold("TEST_FIRST_WRITE_REACHED")
                self.assertIn(operation, ("get-template", "list-change-sets"))
                body = ({"StagesAvailable": ["Original"], "TemplateBody": response}
                        if operation == "get-template" else {"Summaries": []})
                return SimpleNamespace(returncode=0, stderr="", stdout=json.dumps(body))

            identity = {"Account": ACCOUNT, "Arn": f"arn:aws:sts::{ACCOUNT}:assumed-role/"
                        f"ipad-game-github-developer/{cli.SESSION}"}
            with (
                self.subTest(matches=matches, representation=type(response)),
                patch.object(plan, "BASE", byte_pin),
                patch.object(plan, "NEXT", cli.guard.digest(candidate)),
                patch.object(cli.cli, "require_owner"),
                patch.object(cli.cli, "aws", side_effect=[identity, {"Stacks": [{"StackId": STACK}]}]),
                patch.object(cli.cli, "github", return_value={"ref": "refs/heads/main", "object": {"sha": pinned_sha}}),
                patch.object(cli.initial, "snapshot", return_value={}),
                patch.object(cli.subprocess, "run", side_effect=transport),
                self.assertRaisesRegex(Hold, "TEST_FIRST_WRITE_REACHED" if matches else "ZIP_EVIDENCE_ORIGINAL"),
            ):
                cli.run(raw, manifest, json.dumps(candidate).encode(), env)
            self.assertEqual(calls, ["get-template", "get-template", "list-change-sets", "create-change-set"]
                             if matches else ["get-template"])
