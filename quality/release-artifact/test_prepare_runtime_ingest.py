import base64
from datetime import datetime, timezone
import hashlib
import unittest

from prepare_runtime_ingest import prepare
from test_verify_lambda_candidate import fixture

NOW = datetime(2027,1,1,tzinfo=timezone.utc)

class TestIngest(unittest.TestCase):
    def setUp(self):
        self.pin,self.run,self.artifact,self.archive,self.outer = fixture()
        self.head = {"ref":"refs/heads/main","object":{"type":"commit","sha":self.pin["commit"]}}

    def plan(self, account="222222222222"):
        return prepare(account,self.pin,self.head,self.run,self.artifact,self.archive,NOW)

    def test_exact_immutable_put(self):
        b, req = self.plan()
        d = hashlib.sha256(b).digest()
        self.assertEqual(b,self.outer["lambda.zip"])
        self.assertEqual(req, {
            "Bucket":"ipad-game-lambda-artifacts-222222222222-ap-northeast-1",
            "Key":"releases/runtime/sha256/"+d.hex()+"/lambda.zip",
            "ExpectedBucketOwner":"222222222222",
            "IfNoneMatch":"*","ChecksumAlgorithm":"SHA256",
            "ChecksumSHA256":base64.b64encode(d).decode(),
            "ServerSideEncryption":"AES256","ContentType":"application/zip",
        })

    def test_private_scope_and_main_are_required(self):
        self.run["head_repository"]["private"] = False
        with self.assertRaises(ValueError): self.plan()
        self.run["head_repository"]["private"] = True
        self.head["object"]["sha"] = "0"*40
        with self.assertRaises(ValueError): self.plan()

    def test_mismatched_digest_and_account_fail_closed(self):
        with self.assertRaises(ValueError): self.plan("../not-account")
        self.pin["lambda_sha256"] = "0"*64
        with self.assertRaises(ValueError): self.plan()
