import copy
import unittest

import held_storage_readback as r
from account_preflight import Hold
from test_stopped_storage_preview import ACCOUNT, STACK, ROOT
import stopped_storage_preview as p


BUCKET = f"ipad-game-web-{ACCOUNT}-{p.REGION}"
EDGE = "E123456789012"
OAC = "E999999999999"


def fixture():
    physical = {"Data": p.TABLE, "Web3C8945DB": BUCKET, "Cdn9963B1AD": EDGE,
                "CdnOrigin1S3OriginAccessControl6AC0AEFC": OAC, "WebPolicy83ABEB90": "policy"}
    return {
        "describe-stacks": {"Stacks": [{"StackName": p.STACK, "StackId": STACK, "StackStatus": "CREATE_COMPLETE"}]},
        "list-stack-resources": {"StackResourceSummaries": [
            dict(LogicalResourceId=k, ResourceType=v, ResourceStatus="CREATE_COMPLETE", PhysicalResourceId=physical[k])
            for k, v in p.RESOURCES.items()]},
        "describe-table": {"Table": {"TableArn": f"arn:aws:dynamodb:{p.REGION}:{ACCOUNT}:table/{p.TABLE}",
                                     "TableStatus": "ACTIVE", "DeletionProtectionEnabled": True}},
        "describe-continuous-backups": {"ContinuousBackupsDescription": {"ContinuousBackupsStatus": "ENABLED",
            "PointInTimeRecoveryDescription": {"PointInTimeRecoveryStatus": "ENABLED"}}},
        "get-public-access-block": {"PublicAccessBlockConfiguration": dict.fromkeys(r.BLOCKS, True)},
        "get-bucket-policy-status": {"PolicyStatus": {"IsPublic": False}},
        "get-distribution": {"Distribution": {"Id": EDGE, "ARN": f"arn:aws:cloudfront::{ACCOUNT}:distribution/{EDGE}",
            "Status": "Deployed", "DistributionConfig": {"Enabled": False, "Origins": {"Quantity": 1, "Items": [
                {"OriginAccessControlId": OAC, "DomainName": f"{BUCKET}.s3.{p.REGION}.amazonaws.com",
                 "S3OriginConfig": {"OriginAccessIdentity": ""}}]}}}},
    }


class Readback(unittest.TestCase):
    def test_only_scoped_reads_and_complete_proof(self):
        responses, calls = fixture(), []
        def read(service, op, **kw):
            calls.append(op)
            if service == "s3api":
                self.assertEqual(kw, dict(Bucket=BUCKET, ExpectedBucketOwner=ACCOUNT))
            elif service == "cloudformation":
                self.assertEqual(kw, dict(StackName=STACK))
            elif service == "dynamodb":
                self.assertEqual(kw, dict(TableName=p.TABLE))
            elif service == "cloudfront":
                self.assertEqual(kw, dict(Id=EDGE))
            return responses[op]
        self.assertEqual(r.verify(ACCOUNT, STACK, read), "HELD_STORAGE_CREATED_FIVE_VERIFIED_INGRESS_OFF")
        self.assertEqual(calls, list(responses))

    def test_wrong_target_does_not_read(self):
        for target in (STACK.replace(ACCOUNT, "000000000000"), ROOT + "stack/other/x"):
            with self.subTest(target=target), self.assertRaisesRegex(Hold, "READBACK_TARGET"):
                r.verify(ACCOUNT, target, lambda *_args, **_kw: self.fail("read attempted"))

    def test_unfinished_or_ambiguous_readback_fails_closed(self):
        base = fixture()
        inputs = (
            ("describe-stacks", ("Stacks", 0, "StackStatus"), "CREATE_IN_PROGRESS"),
            ("describe-stacks", ("NextToken",), "more"),
            ("list-stack-resources", ("NextToken",), "more"),
            ("list-stack-resources", ("StackResourceSummaries", 0, "PhysicalResourceId"), "wrong"),
            ("list-stack-resources", ("StackResourceSummaries", 0, "ResourceStatus"), "CREATE_FAILED"),
            ("describe-table", ("Table", "DeletionProtectionEnabled"), False),
            ("describe-continuous-backups", ("ContinuousBackupsDescription", "PointInTimeRecoveryDescription",
                                             "PointInTimeRecoveryStatus"), "DISABLED"),
            ("get-public-access-block", ("PublicAccessBlockConfiguration", "BlockPublicPolicy"), False),
            ("get-bucket-policy-status", ("PolicyStatus", "IsPublic"), True),
            ("get-distribution", ("Distribution", "DistributionConfig", "Enabled"), True),
            ("get-distribution", ("Distribution", "Status"), "InProgress"),
            ("get-distribution", ("Distribution", "DistributionConfig", "Origins", "Items", 0,
                                  "OriginAccessControlId"), "EOTHER"),
        )
        for operation, path, value in inputs:
            with self.subTest(operation=operation, path=path):
                responses = copy.deepcopy(base)
                node = responses[operation]
                for part in path[:-1]:
                    node = node[part]
                node[path[-1]] = value
                with self.assertRaises(Hold):
                    r.verify(ACCOUNT, STACK, lambda _, op, **kw: responses[op])


if __name__ == "__main__":
    unittest.main()
