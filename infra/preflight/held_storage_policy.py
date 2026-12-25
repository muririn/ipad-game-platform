"""Build the short-lived allowlist; never attach or modify an IAM policy."""
import json
import re

import stopped_storage_preview as storage


def policy(account, run, attempt):
    storage.require(re.fullmatch(r"[0-9]{12}", account) and
                    re.fullmatch(r"[1-9][0-9]{0,19}", run) and
                    re.fullmatch(r"[1-9][0-9]{0,9}", attempt), "SESSION_INPUT")
    region = storage.REGION
    stack = f"arn:aws:cloudformation:{region}:{account}:stack/{storage.STACK}/*"
    bucket = f"arn:aws:s3:::ipad-game-web-{account}-{region}"
    table = f"arn:aws:dynamodb:{region}:{account}:table/{storage.TABLE}"
    edge = f"arn:aws:cloudfront::{account}:"
    scope = f"{storage.CHANGE}-{run}-{attempt}"

    def allow(action, resource, **conditions):
        result = dict(Effect="Allow", Action=action, Resource=resource)
        if conditions:
            result["Condition"] = conditions
        return result

    return json.dumps({"Version": "2012-10-17", "Statement": [
        allow(["cloudtrail:LookupEvents", "s3:ListAllMyBuckets"], "*",
              StringEquals={"aws:RequestedRegion": region}),
        allow(["cloudformation:Describe*", "cloudformation:GetTemplate", "cloudformation:ListChangeSets",
               "cloudformation:ListStackResources"], stack),
        allow("cloudformation:ExecuteChangeSet", stack, StringEquals={"cloudformation:ChangeSetName": scope}),
        allow(["s3:CreateBucket", "s3:Get*", "s3:ListBucket", "s3:PutBucketPolicy", "s3:PutBucketVersioning",
               "s3:PutBucketPublicAccessBlock", "s3:PutBucketOwnershipControls", "s3:PutLifecycleConfiguration",
               "s3:PutEncryptionConfiguration", "s3:PutBucketTagging"], bucket),
        allow(["dynamodb:CreateTable", "dynamodb:Describe*", "dynamodb:UpdateContinuousBackups",
               "dynamodb:ListTagsOfResource", "dynamodb:TagResource"], table),
        allow(["cloudfront:CreateDistribution", "cloudfront:CreateDistributionWithTags"], "*",
              StringEquals={"aws:RequestTag/Project": "ipad-game"}),
        allow(["cloudfront:GetDistribution", "cloudfront:GetDistributionConfig",
               "cloudfront:ListTagsForResource", "cloudfront:TagResource"], edge+"distribution/*",
              StringEquals={"aws:ResourceTag/Project": "ipad-game"}),
        allow("cloudfront:CreateOriginAccessControl", "*"),
        allow(["cloudfront:GetOriginAccessControl", "cloudfront:GetOriginAccessControlConfig"], edge+"origin-access-control/*"),
    ]}, separators=(",", ":"))
