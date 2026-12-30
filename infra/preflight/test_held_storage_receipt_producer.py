import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import held_storage_cli as cli
from account_preflight import Hold
from test_stopped_storage_preview import ACCOUNT, GUID, ROOT, STACK, fake, fixture


class Producer(unittest.TestCase):
    def setUp(self):
        parent = tempfile.TemporaryDirectory()
        self.addCleanup(parent.cleanup)
        self.root = Path(parent.name).resolve(strict=True)
        self.receipt = self.root / "receipt"
        self.receipt.mkdir()
        self.output = self.receipt / cli.PREVIEW_RECEIPT_FILE
        self.body, self.raw, self.manifest, self.pin = fixture()
        self.env = dict(GITHUB_REPOSITORY=cli.CANONICAL, GITHUB_REPOSITORY_ID=cli.REPOSITORY_ID,
                        GITHUB_ACTOR_ID=cli.OWNER_ID, GITHUB_TRIGGERING_ACTOR="muririn",
                        GITHUB_EVENT_NAME="workflow_dispatch", GITHUB_REF="refs/heads/main",
                        GITHUB_SHA="a" * 40, GITHUB_WORKFLOW_SHA="a" * 40, GITHUB_RUN_ID="42",
                        GITHUB_RUN_ATTEMPT="2", RUNNER_TEMP=str(self.root),
                        STORAGE_RECEIPT_DIRECTORY=str(self.receipt),
                        GITHUB_WORKFLOW_REF=f"{cli.CANONICAL}/{cli.receipt.WORKFLOW}@refs/heads/main")

    def run_preview(self, env=None):
        return cli.preview_with_receipt(self.raw, self.manifest, self.pin, ACCOUNT,
                                        env if env is not None else self.env)

    def aws(self, *, bad_template=False):
        responses, calls = fake(self.body), []
        name = f"{cli.storage.CHANGE}-42-2"
        change = ROOT + f"changeSet/{name}/{GUID}"
        response = responses["create-change-set"] = dict(Id=change, StackId=STACK)
        responses["describe-change-set"].update(ChangeSetName=name, ChangeSetId=change)
        if bad_template:
            responses["get-template"]["TemplateBody"] = "{}"

        def read(_, op, **kw):
            calls.append((op, kw))
            self.assertFalse(self.output.exists())
            return responses[op]

        actual_preview = cli.storage.preview
        def use_fake_aws(*args, **options):
            return actual_preview(*args, aws=read, **options)
        return use_fake_aws, calls, response

    def test_only_verified_cloud_response_writes_exactly_one_receipt(self):
        adapter, calls, response = self.aws()
        with patch.object(cli.storage, "preview", side_effect=adapter):
            self.assertEqual(self.run_preview(), "HELD_STORAGE_PREVIEW_VERIFIED_FIVE_ADD_ZERO_DEPLOYED")
        request, = [kw for op, kw in calls if op == "create-change-set"]
        self.assertEqual(calls[-1][0], "list-stack-resources")
        self.assertEqual(list(self.receipt.iterdir()), [self.output])
        cli.receipt.verify_receipt(self.output.read_bytes(), head=self.env["GITHUB_SHA"], run=42, attempt=2,
                                   account=ACCOUNT, raw=self.raw, manifest=self.manifest, pin=self.pin,
                                   request=request, response=response)
        self.assertEqual(json.loads(self.output.read_bytes())["operation"], "CREATE")

    def test_verified_create_call_but_wrong_readback_yields_no_receipt(self):
        adapter, calls, _ = self.aws(bad_template=True)
        with patch.object(cli.storage, "preview", side_effect=adapter), self.assertRaisesRegex(Hold, "ORIGINAL_TEMPLATE_MISMATCH"):
            self.run_preview()
        self.assertEqual([op for op, _ in calls].count("create-change-set"), 1)
        self.assertEqual(list(self.receipt.iterdir()), [])

    def test_invalid_identity_location_or_attempt_stops_before_aws(self):
        alias = self.root / "alias"
        alias.symlink_to(self.receipt, target_is_directory=True)
        for patch_env in (dict(GITHUB_WORKFLOW_SHA="f" * 40), dict(GITHUB_WORKFLOW_REF="main"),
                          dict(GITHUB_RUN_ATTEMPT="02"), dict(GITHUB_RUN_ID="0"),
                          dict(STORAGE_RECEIPT_DIRECTORY=str(self.root)), dict(STORAGE_RECEIPT_DIRECTORY="relative"),
                          dict(STORAGE_RECEIPT_DIRECTORY="/"), dict(STORAGE_RECEIPT_DIRECTORY=str(alias))):
            with self.subTest(patch_env=patch_env), patch.object(cli.storage, "preview") as preview:
                with self.assertRaises(Hold):
                    self.run_preview(self.env | patch_env)
                preview.assert_not_called()

    def test_existing_file_is_never_replaced_and_prevents_create(self):
        self.output.write_bytes(b"previous")
        with patch.object(cli.storage, "preview") as preview, self.assertRaisesRegex(Hold, "NOT_EMPTY"):
            self.run_preview()
        preview.assert_not_called()
        self.assertEqual(self.output.read_bytes(), b"previous")


if __name__ == "__main__":
    unittest.main()
