import copy
from hashlib import sha256
import json
import unittest
from unittest.mock import patch
from types import SimpleNamespace

import stopped_storage_preview as p
from account_preflight import Hold

ACCOUNT = "123456789012"
GUID = "12345678-1234-1234-1234-123456789012"
ROOT = f"arn:aws:cloudformation:{p.REGION}:{ACCOUNT}:"
STACK = ROOT + f"stack/{p.STACK}/{GUID}"
CHANGE = ROOT + f"changeSet/{p.CHANGE}/{GUID}"


def fixture():
    rows = {key: {"Type": value, "Properties": {}} for key, value in p.RESOURCES.items()}
    rows["Cdn9963B1AD"]["Properties"]["DistributionConfig"] = {"Enabled": False, "Origins": [{}]}
    for key in ("Web3C8945DB", "Data"):
        rows[key].update(DeletionPolicy="Retain", UpdateReplacePolicy="Retain")
    rows["Data"]["Properties"].update(TableName=p.TABLE, DeletionProtectionEnabled=True,
        PointInTimeRecoverySpecification={"PointInTimeRecoveryEnabled": True})
    rows["Web3C8945DB"]["Properties"].update(
        BucketName={"Fn::Join": ["", ["ipad-game-web-", {"Ref": "AWS::AccountId"}, "-", {"Ref": "AWS::Region"}]]},
        PublicAccessBlockConfiguration=dict.fromkeys(("BlockPublicAcls", "BlockPublicPolicy",
                                                       "IgnorePublicAcls", "RestrictPublicBuckets"), True))
    body = dict(Resources=rows, Outputs=dict.fromkeys(
        ("HeldDistributionHostname", "ReleaseBucket", "ReleaseDistributionId"), {}))
    raw = json.dumps(body).encode()
    pin = sha256(raw).hexdigest()
    manifest = dict(schemaVersion=1, stackName=p.STACK, region=p.REGION, templateFile="storage.template.json",
                    templateSha256=pin, operation="candidate-only", ingress="held", awsExecuted=False)
    return body, raw, json.dumps(manifest).encode(), pin


def fake(body):
    return {
        "get-caller-identity": dict(Account=ACCOUNT, Arn=f"arn:aws:sts::{ACCOUNT}:assumed-role/ipad-game-github-developer/ipad-game-storage-preview"),
        "list-stacks": dict(StackSummaries=[]),
        "describe-table": None, "head-bucket": None, "list-buckets": {"Buckets": []},
        "create-change-set": dict(Id=CHANGE, StackId=STACK),
        "describe-change-set": dict(Status="CREATE_COMPLETE", ExecutionStatus="AVAILABLE", ChangeSetId=CHANGE,
            ChangeSetName=p.CHANGE, StackId=STACK, StackName=p.STACK, Changes=[
                dict(Type="Resource", ResourceChange=dict(LogicalResourceId=k, ResourceType=v, Action="Add"))
                for k, v in p.RESOURCES.items()]),
        "get-template": dict(StagesAvailable=["Original"], TemplateBody=json.dumps(body)),
        "describe-stacks": dict(Stacks=[dict(StackName=p.STACK, StackId=STACK, StackStatus="REVIEW_IN_PROGRESS")]),
        "list-stack-resources": dict(StackResourceSummaries=[]),
    }


class PreviewTests(unittest.TestCase):
    def test_preview_only(self):
        body, raw, manifest, pin = fixture()
        responses, operations = fake(body), []
        def aws(_, operation, **kw):
            operations.append(operation)
            if operation == "list-buckets":
                self.assertEqual(kw, dict(Prefix=f"ipad-game-web-{ACCOUNT}-{p.REGION}", paginate=True))
            if operation == "create-change-set":
                self.assertEqual((kw["ChangeSetType"], kw["ImportExistingResources"]), ("CREATE", False))
            return responses[operation]
        self.assertEqual(p.preview(raw, manifest, pin, ACCOUNT, "42-1", aws),
                         "HELD_STORAGE_PREVIEW_VERIFIED_FIVE_ADD_ZERO_DEPLOYED")
        self.assertEqual(operations.count("create-change-set"), 1)
        self.assertNotIn("execute-change-set", operations)
        self.assertNotIn("delete-change-set", operations)

    def test_bad_identity_and_existing_names_stop_before_any_write(self):
        body, raw, manifest, pin = fixture()
        for key, value in (("get-caller-identity", dict(Account="999", Arn="other")),
                           ("list-stacks", dict(StackSummaries=[dict(StackName=p.STACK, StackStatus="CREATE_COMPLETE")])),
                           ("describe-table", {}), ("head-bucket", {}),
                           ("list-buckets", {"Buckets": [], "NextToken": "unobserved"}),
                           ("list-buckets", {"Buckets": [], "ContinuationToken": "unobserved"}),
                           ("list-buckets", {"Buckets": [], "Prefix": "other"}),
                           ("list-buckets", {"Buckets": [{"Name": "unexpected"}]}),
                           ("list-buckets", {"Buckets": [], "Unexpected": []})):
            with self.subTest(key=key):
                responses = fake(body)
                responses[key] = value
                operations = []
                def aws(_, operation, **_kwargs):
                    operations.append(operation)
                    return responses[operation]
                with self.assertRaises(Hold):
                    p.preview(raw, manifest, pin, ACCOUNT, "42-1", aws)
                self.assertNotIn("create-change-set", operations)

    def test_replacement_wrong_template_and_nonzero_resources_hold(self):
        body, raw, manifest, pin = fixture()
        for key in ("replace", "template", "resource"):
            with self.subTest(key=key):
                responses = fake(body)
                if key == "replace":
                    responses["describe-change-set"]["Changes"][0]["ResourceChange"]["Replacement"] = "True"
                if key == "template":
                    actual = copy.deepcopy(body)
                    actual["Outputs"]["Extra"] = "bad"
                    responses["get-template"]["TemplateBody"] = json.dumps(actual)
                if key == "resource":
                    responses["list-stack-resources"]["StackResourceSummaries"] = [{}]
                with self.assertRaises(Hold):
                    p.preview(raw, manifest, pin, ACCOUNT, "42-1", lambda _, op, **kw: responses[op])

    def test_fresh_only_creates_against_exact_empty_review(self):
        body, raw, manifest, pin = fixture()
        responses, operations = fake(body), []
        name = f"{p.CHANGE}-42-2"
        change = ROOT + f"changeSet/{name}/{GUID}"
        responses["list-stacks"]["StackSummaries"] = [
            dict(StackName=p.STACK, StackId=STACK, StackStatus="REVIEW_IN_PROGRESS")]
        responses["create-change-set"] = dict(Id=change, StackId=STACK)
        responses["describe-change-set"].update(ChangeSetName=name, ChangeSetId=change)

        def aws(_, operation, **kw):
            operations.append(operation)
            if operation == "create-change-set":
                self.assertEqual(operations[-3:], ["describe-stacks", "list-stack-resources", "create-change-set"])
                self.assertEqual(kw["StackName"], STACK)
                self.assertEqual(kw["ChangeSetType"], "CREATE")
                self.assertEqual(kw["ClientToken"], "held-storage-42-2")
                self.assertEqual(kw["ChangeSetName"], name)
                self.assertNotIn("RoleARN", kw)
            return responses[operation]
        self.assertEqual(p.preview(raw, manifest, pin, ACCOUNT, "42-2", aws, fresh=True),
                         "HELD_STORAGE_PREVIEW_VERIFIED_FIVE_ADD_ZERO_DEPLOYED")
        self.assertEqual(operations.count("create-change-set"), 1)
        self.assertFalse(any(op.startswith(("delete-", "execute-", "update-")) for op in operations))

    def test_fresh_rejects_nonempty_uncertain_or_changed_stack_before_create(self):
        body, raw, manifest, pin = fixture()
        review = dict(StackName=p.STACK, StackId=STACK, StackStatus="REVIEW_IN_PROGRESS")
        for mutation in ("foreign-id", "other-stack", "two-stacks", "list-token", "existing",
                         "describe-token", "assumed-role", "resources-token", "changed-on-second-read"):
            with self.subTest(mutation=mutation):
                responses, operations = fake(body), []
                responses["list-stacks"]["StackSummaries"] = [review.copy()]
                listed = responses["list-stacks"]["StackSummaries"]
                if mutation == "foreign-id":
                    listed[0]["StackId"] = STACK.replace(ACCOUNT, "000000000000")
                elif mutation == "other-stack":
                    listed[0]["StackName"] = "ipad-game-app-runtime"
                elif mutation == "two-stacks":
                    listed.append(review.copy())
                elif mutation == "list-token":
                    responses["list-stacks"]["NextToken"] = "next"
                elif mutation == "existing":
                    responses["list-stack-resources"]["StackResourceSummaries"] = [{}]
                elif mutation == "describe-token":
                    responses["describe-stacks"]["NextToken"] = "next"
                elif mutation == "assumed-role":
                    responses["describe-stacks"]["Stacks"][0]["RoleARN"] = "unexpected"
                elif mutation == "resources-token":
                    responses["list-stack-resources"]["NextToken"] = "next"

                def aws(_, operation, **kw):
                    operations.append(operation)
                    if mutation == "changed-on-second-read" and operation == "describe-stacks" and operations.count(operation) == 2:
                        responses[operation]["Stacks"][0]["StackStatus"] = "CREATE_IN_PROGRESS"
                    return responses[operation]
                with self.assertRaises(Hold):
                    p.preview(raw, manifest, pin, ACCOUNT, "42-2", aws, fresh=True)
                self.assertNotIn("create-change-set", operations)

    def test_legacy_preview_still_rejects_placeholder_and_fresh_rejects_old_arn(self):
        body, raw, manifest, pin = fixture()
        for fresh in (False, True):
            with self.subTest(fresh=fresh):
                responses, operations = fake(body), []
                responses["list-stacks"]["StackSummaries"] = [
                    dict(StackName=p.STACK, StackId=STACK, StackStatus="REVIEW_IN_PROGRESS")]
                def aws(_, operation, **kw):
                    operations.append(operation)
                    return responses[operation]
                with self.assertRaisesRegex(Hold, "PREVIEW_IDENTITY" if fresh else "STACK_EXISTS_OR_IN_PROGRESS"):
                    p.preview(raw, manifest, pin, ACCOUNT, "42-2", aws, fresh=fresh)
                self.assertEqual(operations.count("create-change-set"), int(fresh))

    def test_cli_refuses_write_operations_outside_preview(self):
        with patch.object(p.subprocess, "run") as invoke, self.assertRaises(Hold):
            p.call("cloudformation", "execute-change-set")
        invoke.assert_not_called()

    def test_structured_describe_accepts_only_exact_absence(self):
        response = SimpleNamespace(returncode=254, stdout="", stderr=json.dumps(
            {"Code": "ResourceNotFoundException", "Message": "private"}))
        with patch.object(p.subprocess, "run", return_value=response) as invoke:
            self.assertIsNone(p.call("dynamodb", "describe-table", TableName=p.TABLE))
        args = invoke.call_args.args[0]
        self.assertIn("ap-northeast-1", args)
        self.assertEqual(args[args.index("--cli-error-format") + 1], "json")
        self.assertEqual(json.loads(args[args.index("--cli-input-json") + 1]), {"TableName": p.TABLE})

    def test_structured_describe_denial_or_ambiguous_output_holds(self):
        for code, rc, out, extra, reason in (
            ("AccessDeniedException", 254, "", "", "DENIED"),
            ("OtherFailure", 254, "", "", "UNCONFIRMED"),
            ("other:ResourceNotFoundException", 254, "", "", "UNCONFIRMED"),
            ("ResourceNotFoundException", 255, "", "", "UNCONFIRMED"),
            ("ResourceNotFoundException", 254, "present", "", "UNCONFIRMED"),
            ("ResourceNotFoundException", 254, "", " warning", "UNCONFIRMED"),
        ):
            error = json.dumps({"Code": code, "Message": "private"}) + extra
            with self.subTest(code=code, rc=rc, out=out, extra=extra), patch.object(
                p.subprocess, "run", return_value=SimpleNamespace(returncode=rc, stdout=out, stderr=error)
            ), self.assertRaisesRegex(Hold, reason):
                p.call("dynamodb", "describe-table", TableName=p.TABLE)
        with patch.object(p.subprocess, "run") as invoke, self.assertRaisesRegex(Hold, "TABLE_LOOKUP_SCOPE"):
            p.call("dynamodb", "describe-table", TableName="other")
        invoke.assert_not_called()

    def test_headonly_404_accepts_next_read_not_a_write(self):
        scope = dict(Bucket=f"ipad-game-web-{ACCOUNT}-{p.REGION}", ExpectedBucketOwner=ACCOUNT)
        for code, status in (("404", None), ("403", "DENIED"), ("400", "UNCONFIRMED"), ("301", "UNCONFIRMED")):
            with self.subTest(code=code), patch.object(p.subprocess, "run", return_value=SimpleNamespace(
                    returncode=254, stdout="", stderr=json.dumps({"Code": code, "Message": "private"}))) as invoke:
                if status:
                    with self.assertRaisesRegex(Hold, status):
                        p.call("s3api", "head-bucket", **scope)
                else:
                    self.assertIsNone(p.call("s3api", "head-bucket", **scope))
                args = invoke.call_args.args[0]
                self.assertIn("--cli-error-format", args)
                self.assertEqual(json.loads(args[args.index("--cli-input-json") + 1]), scope)

    def test_owned_account_inventory_requires_named_prefix_and_bounded_pagination(self):
        prefix = f"ipad-game-web-{ACCOUNT}-{p.REGION}"
        with patch.object(p.subprocess, "run", return_value=SimpleNamespace(
                returncode=0, stdout='{"Buckets":[]}', stderr="")) as invoke:
            self.assertEqual(p.call("s3api", "list-buckets", Prefix=prefix, paginate=True), {"Buckets": []})
        args = invoke.call_args.args[0]
        self.assertIn("--page-size", args)
        self.assertIn("--max-items", args)
        self.assertNotIn("--no-paginate", args)
        self.assertEqual(json.loads(args[args.index("--cli-input-json") + 1]), {"Prefix": prefix})
        with patch.object(p.subprocess, "run") as invoke, self.assertRaisesRegex(Hold, "BUCKET_INVENTORY_SCOPE"):
            p.call("s3api", "list-buckets", paginate=True)
        invoke.assert_not_called()

    def test_ingress_and_digest_are_not_optional(self):
        body, raw, manifest, pin = fixture()
        with self.assertRaisesRegex(Hold, "CANDIDATE_DIGEST"):
            p.artifact(raw, manifest, "0" * 64, ACCOUNT)
        body["Resources"]["Cdn9963B1AD"]["Properties"]["DistributionConfig"]["Enabled"] = True
        changed = json.dumps(body).encode()
        newpin = sha256(changed).hexdigest()
        newmanifest = json.loads(manifest)
        newmanifest["templateSha256"] = newpin
        with self.assertRaisesRegex(Hold, "INGRESS_NOT_HELD"):
            p.artifact(changed, json.dumps(newmanifest).encode(), newpin, ACCOUNT)


if __name__ == "__main__":
    unittest.main()
