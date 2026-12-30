import json
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from account_preflight import Hold
import held_storage_receipt_fetch as fetch
from test_held_storage_binding import gh_fixture, START, END, NOW, SHA


def environment():
    return dict(GITHUB_REPOSITORY=fetch.cli.CANONICAL, GITHUB_REPOSITORY_ID=fetch.cli.REPOSITORY_ID,
                GITHUB_ACTOR_ID=fetch.cli.OWNER_ID, GITHUB_TRIGGERING_ACTOR="muririn",
                GITHUB_EVENT_NAME="workflow_dispatch", GITHUB_REF="refs/heads/main", GITHUB_SHA=SHA,
                GITHUB_WORKFLOW_REF=f"{fetch.cli.CANONICAL}/{fetch.APPLY_WORKFLOW}@refs/heads/main",
                GITHUB_RUN_ATTEMPT="1", STORAGE_APPROVAL="create-held-storage-only",
                STORAGE_PREVIEW_RUN="42", STORAGE_PREVIEW_ATTEMPT="2", STORAGE_GITHUB_TOKEN="x"*24)


class Fetch(unittest.TestCase):
    def test_workflow_reads_receipt_before_aws_credentials_and_uploads_only_exact_file(self):
        root = Path(__file__).resolve().parents[2]
        apply = (root / fetch.APPLY_WORKFLOW).read_text()
        self.assertLess(apply.index("held_storage_receipt_fetch.py"), apply.index("configure-aws-credentials"))
        preview = (root / fetch.binding.PREVIEW).read_text()
        self.assertIn("path: ${{ steps.receipt.outputs.directory }}/preview-receipt.json", preview)
        self.assertIn("overwrite: false", preview)

    def test_header_validator_accepts_opaque_supported_shapes_only(self):
        old = "ghs_" + "x"*36
        newer = "ghs_1234_" + "abc_"*4 + "." + "def-"*130 + "." + "ghi"*5
        for token in (old, newer):
            self.assertTrue(fetch.valid_transport_token(token))
        for token in ("", None, "x"*4097, *(old+v for v in ('"', '\\', '\r', '\n', '\t', ' ', ':'))):
            self.assertFalse(fetch.valid_transport_token(token))
            with self.assertRaises(Hold):
                fetch.receipt_transport(42, 2, token, run_command=None)

    def test_transport_does_not_send_token_in_process_arguments(self):
        env = environment() | {"STORAGE_GITHUB_TOKEN": "ghs_1234_" + "abc_"*4 + "." + "def-"*130 + "." + "ghi"*5}
        seen = []
        token = env["STORAGE_GITHUB_TOKEN"]

        def github(url, presented):
            self.assertEqual(presented, token)
            if url.endswith("/git/ref/heads/main"):
                return dict(ref="refs/heads/main", object=dict(type="commit", sha=SHA))
            self.assertEqual(url, f"{fetch.binding.API}/actions/runs/42/attempts/2")
            return gh_fixture()

        def run(args, **kw):
            self.assertFalse(any(token in arg for arg in args))
            self.assertIn(b"Bearer " + token.encode(), kw["input"])
            self.assertNotIn("--location-trusted", args)
            self.assertIn("=https", args)
            seen.append(args[-1])
            if "name=" in args[-1]:
                self.assertNotIn("--location", args)
                return SimpleNamespace(returncode=0, stdout=json.dumps({"ok": True}).encode())
            self.assertIn("--location", args)
            return SimpleNamespace(returncode=0, stdout=b"archive")

        def validation(**kw):
            self.assertEqual(tuple(x.strftime("%Y-%m-%dT%H:%M:%SZ") for x in (kw["start"], kw["end"])),
                             (START, END))
            self.assertEqual(kw["list_by_name"](42, fetch.artifacts.artifact_name(42, 2)), {"ok": True})
            self.assertEqual(kw["download"](5, 8193), b"archive")
            return b"verified"

        with patch.object(fetch.artifacts, "read_artifact", side_effect=validation):
            self.assertEqual(fetch.fetch(env, run_command=run, github=github, now=NOW), b"verified")
        self.assertEqual(seen, [f"{fetch.binding.API}/actions/runs/42/artifacts?name=held-storage-create-receipt-42-2",
                                f"{fetch.binding.API}/actions/artifacts/5/zip"])

    def test_wrong_workflow_approval_owner_and_attempt_rejected_before_network(self):
        for override in ({"GITHUB_WORKFLOW_REF": "foreign"}, {"STORAGE_APPROVAL":"hold"},
                         {"GITHUB_TRIGGERING_ACTOR":"someone"}, {"GITHUB_RUN_ATTEMPT":"2"}):
            with self.subTest(override=override), self.assertRaises(Hold):
                fetch.fetch(environment() | override, github=None, run_command=None, now=NOW)

    def test_expired_incident_cannot_be_read_as_an_apply_receipt(self):
        for run, attempt in ((r, a) for r in ("52758260722", "52768585769") for a in ("1", "2")):
            env = environment() | {"STORAGE_PREVIEW_RUN": run, "STORAGE_PREVIEW_ATTEMPT": attempt}
            with self.subTest(run=run, attempt=attempt), patch.object(fetch.binding, "run_binding") as bind:
                with self.assertRaisesRegex(Hold, "CLI_HISTORICAL_NOT_EXECUTABLE"):
                    fetch.fetch(env)
                bind.assert_not_called()
