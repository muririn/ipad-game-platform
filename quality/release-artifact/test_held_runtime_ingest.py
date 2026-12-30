from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import Mock, patch

from held_runtime_ingest import descriptor, get_request, local_zip, new_json
from prepare_held_runtime_source import digest
from prepare_runtime_ingest import request_for_digest
from verify_production_source import REPO_ID


class HeldIngestTest(TestCase):
    def setUp(self):
        self.account = "111111111111"
        self.sha = "a" * 40
        self.data = b"fixture expected ZIP bytes"
        self.digest = digest(self.data)
        self.receipt = {"schema": "ipad-game.held-runtime-local.v1", "repositoryId": REPO_ID,
                        "sourceSha": self.sha, "verifyRun": 11, "verifyAttempt": 1,
                        "lambdaZip": {"name": "lambda.zip", "sha256": self.digest, "bytes": len(self.data)},
                        "uploaded": False, "pairComplete": False}
        self.put = request_for_digest(self.account, self.digest)
        self.saved = {"ChecksumSHA256": self.put["ChecksumSHA256"], "VersionId": "exact+A/7",
                      "ServerSideEncryption": "AES256"}
        self.returned = {**self.saved, "ContentLength": len(self.data)}

    def test_correct_source_and_object_only(self):
        get = Mock()
        with patch("held_runtime_ingest.verify_pin") as source:
            plan = local_zip(self.account, self.sha, 11, 1, self.digest, self.receipt, self.data, get)
            source.assert_called_once_with(get, self.sha, 11, 1)
        self.assertEqual(plan["IfNoneMatch"], "*")
        self.assertEqual(plan["ExpectedBucketOwner"], self.account)
        self.assertEqual(plan["Key"], f"releases/runtime/sha256/{self.digest}/lambda.zip")
        self.assertNotIn("ACL", plan)
        self.assertEqual(get_request(plan, self.saved), {
            "Bucket": plan["Bucket"], "Key": plan["Key"], "VersionId": "exact+A/7",
            "ExpectedBucketOwner": self.account, "ChecksumMode": "ENABLED",
        })
        self.assertEqual(descriptor(plan, self.saved, self.returned, self.data, self.data), {
            "bucket": plan["Bucket"], "key": plan["Key"], "versionId": "exact+A/7",
            "checksumSHA256": plan["ChecksumSHA256"],
        })

    def test_stale_source_stops(self):
        with patch("held_runtime_ingest.verify_pin", side_effect=ValueError), self.assertRaises(ValueError):
            local_zip(self.account, self.sha, 11, 1, self.digest, self.receipt, self.data, Mock())

    def test_rejects_forged_receipt_or_digest(self):
        with patch("held_runtime_ingest.verify_pin"):
            for against, receipt in ((self.digest, {**self.receipt, "verifyAttempt": True}),
                                     (self.digest, {**self.receipt, "sourceSha": "b" * 40}),
                                     ("b" * 64, self.receipt)):
                with self.subTest(receipt=receipt), self.assertRaises(ValueError):
                    local_zip(self.account, self.sha, 11, 1, against, receipt, self.data, Mock())

    def test_rejects_missing_invalid_or_wrong_version(self):
        for fields in ({"VersionId": None}, {"VersionId": "null"}, {"VersionId": "a b"},
                       {"ChecksumSHA256": None}, {"ServerSideEncryption": "aws:kms"}):
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                get_request(self.put, {**self.saved, **fields})
        for fields in ({"VersionId": "other"}, {"ContentLength": 0}, {"DeleteMarker": True},
                       {"ChecksumType": "COMPOSITE"}, {"ServerSideEncryption": None},
                       {"ChecksumSHA256": "wrong"}):
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                descriptor(self.put, self.saved, {**self.returned, **fields}, self.data, self.data)
        with self.assertRaises(ValueError):
            descriptor(self.put, self.saved, self.returned, b"tampered", self.data)

    def test_never_overwrites_handoff_files(self):
        with TemporaryDirectory() as root:
            path = Path(root) / "descriptor.json"
            new_json(path, {"x": 1})
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            with self.assertRaises(FileExistsError):
                new_json(path, {"x": 2})
