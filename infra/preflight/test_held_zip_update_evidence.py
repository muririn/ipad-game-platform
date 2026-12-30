"""Physical readback tests use synthetic responses only."""
import json
import unittest
from unittest.mock import patch

from account_preflight import Hold
import held_zip_readonly as plan
import held_zip_update_evidence as evidence
from test_held_storage_readback import fixture
from test_stopped_storage_preview import ACCOUNT, STACK
import stopped_storage_preview as storage


class Evidence(unittest.TestCase):
    def setup_fixture(self):
        r = fixture()
        prior = {x["LogicalResourceId"]: x["PhysicalResourceId"]
                 for x in r["list-stack-resources"]["StackResourceSummaries"]}
        name = evidence.bucket_name(ACCOUNT)
        r["describe-stacks"]["Stacks"][0]["StackStatus"] = "UPDATE_COMPLETE"
        r["list-stack-resources"]["StackResourceSummaries"] += [
            dict(LogicalResourceId=k, PhysicalResourceId=name, ResourceType=v,
                 ResourceStatus="CREATE_COMPLETE") for k, v in plan.ADD.items()]
        r["describe-stack-events"] = {"StackEvents": [{
            "ClientRequestToken": "held-zip-1-1", "StackId": STACK, "PhysicalResourceId": STACK,
            "LogicalResourceId": storage.STACK, "ResourceType": "AWS::CloudFormation::Stack",
            "ResourceStatus": "UPDATE_COMPLETE",
        }]}
        tls = {"Effect": "Deny", "Principal": {"AWS": "*"}, "Action": "s3:*",
               "Resource": [f"arn:aws:s3:::{name}", f"arn:aws:s3:::{name}/*"],
               "Condition": {"Bool": {"aws:SecureTransport": "false"}}}
        r["get-bucket-policy"] = {"Policy": json.dumps({"Version": "2012-10-17", "Statement": [tls]})}
        r["get-bucket-ownership-controls"] = {"OwnershipControls": {"Rules": [
            {"ObjectOwnership": "BucketOwnerEnforced"}]}}
        r["get-bucket-versioning"] = {"Status": "Enabled"}
        r["get-bucket-encryption"] = {"ServerSideEncryptionConfiguration": {"Rules": [
            {"ApplyServerSideEncryptionByDefault": {"SSEAlgorithm": "AES256"}}]}}
        r["get-template"] = {"TemplateBody": "{}", "StagesAvailable": ["Original"]}
        return r, prior

    def check(self, r, prior):
        def read(service, op, **kwargs):
            if service == "s3api":
                self.assertEqual(kwargs["ExpectedBucketOwner"], ACCOUNT)
                if op not in ("get-public-access-block", "get-bucket-policy-status"):
                    self.assertEqual(kwargs["Bucket"], evidence.bucket_name(ACCOUNT))
            return r[op]
        with patch.object(plan, "NEXT", evidence.guard.digest({})):
            return evidence.verify(ACCOUNT, STACK, prior, "held-zip-1-1", read)

    def test_two_additions_and_all_five_survive(self):
        self.assertTrue(self.check(*self.setup_fixture()))

    def test_another_update_is_not_evidence(self):
        r, prior = self.setup_fixture()
        r["describe-stack-events"]["StackEvents"][0]["ClientRequestToken"] = "other"
        self.assertFalse(self.check(r, prior))

    def test_existing_physical_id_change_is_rejected(self):
        r, prior = self.setup_fixture()
        prior["WebPolicy83ABEB90"] = "different"
        with self.assertRaisesRegex(Hold, "ZIP_EVIDENCE_RESOURCES"):
            self.check(r, prior)

    def test_enabled_edge_is_rejected(self):
        r, prior = self.setup_fixture()
        r["get-distribution"]["Distribution"]["DistributionConfig"]["Enabled"] = True
        with self.assertRaisesRegex(Hold, "READBACK_EDGE_NOT_HELD"):
            self.check(r, prior)

    def test_non_tls_policy_and_unversioned_bucket_are_rejected(self):
        r, prior = self.setup_fixture()
        r["get-bucket-policy"]["Policy"] = r["get-bucket-policy"]["Policy"].replace("Deny", "Allow")
        with self.assertRaisesRegex(Hold, "ZIP_EVIDENCE_TLS"):
            self.check(r, prior)
        r, prior = self.setup_fixture()
        r["get-bucket-versioning"]["Status"] = "Suspended"
        with self.assertRaisesRegex(Hold, "ZIP_EVIDENCE_CONFIG"):
            self.check(r, prior)
