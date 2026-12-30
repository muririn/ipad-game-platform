import json
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

from prepare_held_runtime_source import digest, prepare
from verify_production_source import REPO_ID, VERIFY_ID, VERIFY_PATH, REQUIRED_STEPS


class HeldRuntimeTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        self.source = root / "checkout"
        self.source.mkdir()
        self.output = root / "private"
        self.lock = b"trusted locked dependencies"
        (self.source / "package-lock.json").write_bytes(self.lock)
        self.sha = "a" * 40
        self.run = dict(id=151, run_attempt=2, repository={"id": REPO_ID},
                        head_repository={"id": REPO_ID}, workflow_id=VERIFY_ID,
                        path=VERIFY_PATH, event="push", head_branch="main", head_sha=self.sha,
                        status="completed", conclusion="success")
        self.builds = 0
        self.problem = None

    def get(self, path):
        if path == "":
            return {"id": REPO_ID}
        if path == "/git/ref/heads/main":
            return {"ref": "refs/heads/main",
                    "object": {"type": "commit", "sha": "b" * 40 if self.builds and self.problem == "main" else self.sha}}
        if path == "/actions/runs/151":
            return {**self.run, "run_attempt": 3} if self.builds and self.problem == "attempt" else self.run
        self.assertEqual(path, "/actions/runs/151/attempts/2/jobs?per_page=100")
        return {"total_count": 1, "jobs": [dict(name="Local checks", run_id=151, run_attempt=2,
                  head_sha=self.sha, status="completed", conclusion="success",
                  steps=[dict(name=n, status="completed", conclusion="success") for n in REQUIRED_STEPS])]}

    def build(self, source, directory):
        self.builds += 1
        self.assertEqual(source, self.source)
        directory.mkdir()
        archive = directory / "lambda.zip"
        members = [("index.mjs", b"code"), ("THIRD-PARTY-NOTICES.txt", b"license")]
        if self.problem == "extra-entry":
            members.append(("../extra", b"unexpected"))
        with ZipFile(archive, "w") as z:
            for name, data in members:
                z.writestr(name, data)
        data = archive.read_bytes()
        manifest = {"runtime": "nodejs24.x", "handler": "index.handler",
                    "packageLockSha256": digest(self.lock),
                    "files": [{"name": n, "bytes": len(b), "sha256": digest(b)} for n, b in members],
                    "zip": {"name": "lambda.zip", "bytes": len(data), "sha256": digest(data)}}
        if self.problem == "broken-zip":
            archive.write_bytes(data[:-1])
        if self.problem != "missing-manifest":
            (directory / "manifest.json").write_text(json.dumps(manifest))

    def prepare(self, attempt=2):
        prepare(self.source, self.output, self.sha, 151, attempt, self.get, self.build, self.verify_checkout)

    def verify_checkout(self, path, sha):
        self.assertEqual((path, sha), (self.source, self.sha))
        if self.builds and self.problem == "checkout":
            raise ValueError("Checkout changed")

    def test_handoff_only_after_checks(self):
        self.prepare()
        data = json.loads((self.output / "receipt.json").read_bytes())
        self.assertEqual(data["sourceSha"], self.sha)
        self.assertEqual(data["verifyAttempt"], 2)
        self.assertIs(data["uploaded"], False)
        self.assertIs(data["pairComplete"], False)
        self.assertEqual((self.output.stat().st_mode & 0o777), 0o700)

    def test_rejects_wrong_attempt_before_build(self):
        with self.assertRaises(ValueError):
            self.prepare(attempt=1)
        self.assertEqual(self.builds, 0)
        self.assertFalse(self.output.exists())

    def test_rejects_fork_before_build(self):
        self.run["head_repository"] = {"id": 72}
        with self.assertRaises(ValueError):
            self.prepare()
        self.assertEqual(self.builds, 0)

    def test_withholds_receipt_and_cleans_partial_output(self):
        for problem in ("main", "attempt", "checkout", "extra-entry", "broken-zip", "missing-manifest"):
            with self.subTest(problem=problem):
                self.problem = problem
                self.builds = 0
                with self.assertRaises(ValueError):
                    self.prepare()
                self.assertEqual(self.builds, 1)
                self.assertFalse(self.output.exists())

    def test_never_overwrites_existing_output(self):
        self.output.mkdir()
        sentinel = self.output / "keep"
        sentinel.touch()
        with self.assertRaises(FileExistsError):
            self.prepare()
        self.assertTrue(sentinel.is_file())


if __name__ == "__main__":
    unittest.main()
