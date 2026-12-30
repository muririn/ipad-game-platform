"""Build an inline session allowlist; never modify permanent IAM."""
import json
import re

import account_preflight as guard
import held_zip_update as update
import held_zip_update_evidence as evidence
import stopped_storage_preview as storage


def policy(account, run, attempt):
    guard.require(isinstance(account, str) and re.fullmatch(r"[0-9]{12}", account), "ZIP_POLICY_ACCOUNT")
    name = update.change_name(run, attempt)
    region = storage.REGION
    stack = f"arn:aws:cloudformation:{region}:{account}:stack/{storage.STACK}/*"
    zip_bucket = "arn:aws:s3:::" + evidence.bucket_name(account)
    web_bucket = f"arn:aws:s3:::ipad-game-web-{account}-{region}"

    def allow(service, verbs, resource, **conditions):
        return {"Effect": "Allow", "Action": [f"{service}:{v}" for v in verbs.split()],
                "Resource": resource, **({"Condition": conditions} if conditions else {})}

    payload = {"Version": "2012-10-17", "Statement": [
        allow("cloudformation", "DescribeStacks DescribeChangeSet DescribeStackEvents GetTemplate ListStackResources ListChangeSets", stack),
        allow("cloudformation", "CreateChangeSet ExecuteChangeSet", stack,
              StringEquals={"cloudformation:ChangeSetName": name}, Null={"cloudformation:RoleArn": "true"}),
        allow("s3", "GetBucketPublicAccessBlock GetBucketPolicyStatus", [web_bucket, zip_bucket]),
        allow("s3", "CreateBucket", zip_bucket, StringEquals={"s3:LocationConstraint": region}),
        allow("s3", "GetBucket* GetEncryptionConfiguration ListBucket PutBucketPolicy PutBucketVersioning PutBucketPublicAccessBlock PutBucketOwnershipControls PutEncryptionConfiguration PutBucketTagging", zip_bucket),
        allow("dynamodb", "DescribeTable DescribeContinuousBackups",
              f"arn:aws:dynamodb:{region}:{account}:table/{storage.TABLE}"),
        allow("cloudfront", "GetDistribution", f"arn:aws:cloudfront::{account}:distribution/*",
              StringEquals={"aws:ResourceTag/Project": "ipad-game"}),
    ]}
    result = json.dumps(payload, separators=(",", ":"))
    guard.require(len(result) <= 2048, "ZIP_POLICY_SIZE")
    return result
