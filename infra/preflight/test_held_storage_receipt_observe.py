import hashlib
from pathlib import Path
import unittest

import held_storage_receipt_observe as observe
from audit_held_storage import stamp
from test_held_storage_receipt_artifact import package
from test_held_storage_receipt_fetch import environment


class Observe(unittest.TestCase):
    def run_case(self, fail=None):
        env = environment() | {"GITHUB_WORKFLOW_REF":
                              f"{observe.cli.CANONICAL}/{observe.WORKFLOW}@refs/heads/main"}
        if fail == "CONTEXT":
            env["GITHUB_RUN_ATTEMPT"] = "2"
        if fail == "TOKEN_INPUT":
            env["STORAGE_GITHUB_TOKEN"] = "invalid value never logged"
        calls, output = [], []
        raw = package((observe.artifacts.MEMBER, b"example receipt"))
        repo = {"id": observe.binding.REPO_ID}
        owner = {"id": int(observe.cli.OWNER_ID), "login": "muririn"}

        def github(url, token):
            calls.append(url)
            if url.endswith("/git/ref/heads/main"):
                if fail == "CURRENT_REF":
                    raise RuntimeError("sensitive details")
                return dict(ref="refs/heads/main", object=dict(type="commit", sha=env["GITHUB_SHA"]))
            self.assertTrue(url.endswith(f"/{observe.RUN}/attempts/{observe.ATTEMPT}"))
            return dict(id=observe.RUN, run_attempt=observe.ATTEMPT, path=observe.binding.PREVIEW,
                        head_branch="main", head_sha=observe.HEAD, event="workflow_dispatch",
                        status="completed", conclusion="failure" if fail == "HISTORICAL_RUN" else "success",
                        repository=repo, head_repository=repo, actor=owner, triggering_actor=owner,
                        run_started_at="2026-12-30T13:18:31Z", updated_at="2026-12-30T13:19:42Z")

        def listing(run, name):
            calls.append("list")
            if fail == "ARTIFACT_LIST":
                raise RuntimeError("sensitive details")
            item = dict(id=5, name=name, expired=False, size_in_bytes=len(raw),
                        digest="sha256:" + hashlib.sha256(raw).hexdigest(),
                        created_at="2026-12-30T13:19:40Z", expires_at="2026-12-31T13:19:40Z",
                        workflow_run=dict(id=run, head_sha=observe.HEAD, head_branch="main",
                                          repository_id=repo["id"], head_repository_id=repo["id"]))
            if fail == "ARTIFACT_ORIGIN":
                item["workflow_run"]["head_branch"] = "wrong"
            return dict(total_count=1, artifacts=[item])

        def download(ident, limit):
            calls.append("download")
            if fail == "ARTIFACT_DOWNLOAD":
                raise RuntimeError("sensitive details")
            return raw + b"extra" if fail == "ARCHIVE_INTEGRITY" else raw

        def save(e, data):
            calls.append("save")
            self.assertEqual(data, b"example receipt")
            if fail == "TEMPORARY_STORAGE":
                raise RuntimeError("sensitive details")
        now = stamp("2026-12-31T13:19:40Z" if fail == "EXPIRED" else "2026-12-30T15:00:00Z")
        result = observe.observe(env, github=github, transport=lambda *_: (listing, download),
                                 save=save, emit=output.append, now=now)
        return result, output, calls

    def test_success_is_observation_only(self):
        result, output, calls = self.run_case()
        self.assertEqual((result, output), (0, ["RECEIPT_OBSERVATION_PASS_ONLY"]))
        self.assertEqual(calls[-3:], ["list", "download", "save"])

    def test_each_failure_categorized_without_exception_text(self):
        for phase in ("CONTEXT", "TOKEN_INPUT", "CURRENT_REF", "HISTORICAL_RUN", "ARTIFACT_LIST", "ARTIFACT_ORIGIN",
                      "ARTIFACT_DOWNLOAD", "ARCHIVE_INTEGRITY", "TEMPORARY_STORAGE", "EXPIRED"):
            with self.subTest(phase=phase):
                result, output, calls = self.run_case(phase)
                self.assertEqual((result, output), (2, ["RECEIPT_OBSERVATION_STOP " +
                                 ("ARTIFACT_ORIGIN" if phase == "EXPIRED" else phase)]))
                if phase in ("ARTIFACT_ORIGIN", "EXPIRED"):
                    self.assertNotIn("download", calls)

    def test_workflow_has_no_aws_permissions_or_evidence_transfer(self):
        root = Path(__file__).resolve().parents[2]
        deployment = (root / observe.WORKFLOW).read_text()
        for forbidden in ("id-token", "secrets.", "upload-artifact", "configure-aws"):
            self.assertNotIn(forbidden, deployment)
        self.assertIn("actions: read", deployment)
        self.assertIn("contents: read", deployment)
        self.assertIn("github.run_attempt == '1'", deployment)
