"""Read-only, physical evidence for the held ZIP storage update."""
import json

import account_preflight as guard
import held_storage_readback as storage_evidence
import held_zip_readonly as plan
import stopped_storage_preview as storage

BUCKET_ID = "RuntimeArtifacts2D170D86"
POLICY_ID = "RuntimeArtifactsPolicy77E97721"


def bucket_name(account):
    return f"ipad-game-lambda-artifacts-{account}-{storage.REGION}"


def original(read, stack, digest):
    result = read("cloudformation", "get-template", StackName=stack, TemplateStage="Original")
    body = result["TemplateBody"]
    if isinstance(body, str):
        body = json.loads(body, object_pairs_hook=guard._unique)
    guard.require("Original" in result["StagesAvailable"] and guard.digest(body) == digest,
                  "ZIP_EVIDENCE_ORIGINAL")


def verify(account, stack, prior, token, read):
    events = read("cloudformation", "describe-stack-events", StackName=stack)
    rows = events["StackEvents"]
    guard.require(isinstance(rows, list), "ZIP_EVIDENCE_EVENT")
    matches = [r for r in rows if r.get("ClientRequestToken") == token and r.get("StackId") == stack
               and r.get("PhysicalResourceId") == stack and r.get("LogicalResourceId") == storage.STACK
               and r.get("ResourceType") == "AWS::CloudFormation::Stack"]
    if not matches or matches[0].get("ResourceStatus") != "UPDATE_COMPLETE":
        return False
    guard.require(sum(x.get("ResourceStatus") == "UPDATE_COMPLETE" for x in matches) == 1,
                  "ZIP_EVIDENCE_EVENT")
    original(read, stack, plan.NEXT)
    seen = storage_evidence.snapshot(account, stack, read, additions=plan.ADD)
    name = bucket_name(account)
    guard.require(set(prior) == set(storage.RESOURCES)
                  and all(seen.get(k) == v for k, v in prior.items())
                  and seen[BUCKET_ID] == name and seen[POLICY_ID] == name, "ZIP_EVIDENCE_RESOURCES")
    scope = {"Bucket": name, "ExpectedBucketOwner": account}

    def s3(op):
        return read("s3api", op, **scope)

    block = s3("get-public-access-block")["PublicAccessBlockConfiguration"]
    guard.require(set(block) == storage_evidence.BLOCKS and all(v is True for v in block.values())
                  and s3("get-bucket-policy-status")["PolicyStatus"]["IsPublic"] is False, "ZIP_EVIDENCE_PRIVATE")
    ownership = s3("get-bucket-ownership-controls")["OwnershipControls"]["Rules"]
    guard.require(ownership == [{"ObjectOwnership": "BucketOwnerEnforced"}]
                  and s3("get-bucket-versioning").get("Status") == "Enabled", "ZIP_EVIDENCE_CONFIG")
    encryption = s3("get-bucket-encryption")["ServerSideEncryptionConfiguration"]["Rules"]
    guard.require(len(encryption) == 1 and encryption[0].get("ApplyServerSideEncryptionByDefault")
                  == {"SSEAlgorithm": "AES256"}, "ZIP_EVIDENCE_ENCRYPTION")
    doc = json.loads(s3("get-bucket-policy")["Policy"], object_pairs_hook=guard._unique)
    guard.require(set(doc) == {"Version", "Statement"} and doc["Version"] == "2012-10-17"
                  and len(doc["Statement"]) == 1, "ZIP_EVIDENCE_TLS")
    rule = doc["Statement"][0]
    arn = f"arn:aws:s3:::{name}"
    guard.require(set(rule) - {"Sid"} == {"Effect", "Principal", "Action", "Resource", "Condition"}
                  and rule["Effect"] == "Deny" and rule["Principal"] in ("*", {"AWS": "*"})
                  and rule["Action"] in ("s3:*", ["s3:*"])
                  and isinstance(rule["Resource"], list) and sorted(rule["Resource"]) == [arn, arn + "/*"]
                  and rule["Condition"] == {"Bool": {"aws:SecureTransport": "false"}}, "ZIP_EVIDENCE_TLS")
    original(read, stack, plan.NEXT)
    return True
