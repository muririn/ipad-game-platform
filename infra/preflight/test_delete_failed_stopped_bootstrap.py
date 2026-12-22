import copy
import json
from types import SimpleNamespace
import unittest

import delete_failed_stopped_bootstrap as c
import stopped_release_preview as p

ACCOUNT = "123456789012"
STACK = f"arn:aws:cloudformation:{p.REGION}:{ACCOUNT}:stack/{p.STACK}/00000000-0000-0000-0000-000000000001"
BODY = c.a.template()
ROLES, POLICY = c.a.iam_targets(ACCOUNT, BODY)


def err(code, op="GetRole", msg="missing"):
    return SimpleNamespace(returncode=255, stdout="", stderr=json.dumps({"Code": code, "Message": msg}))


class AWS:
    def __init__(self, session=c.DELETE):
        self.session = session
        self.writes = []
        self.stack = {"StackId": STACK, "StackName": p.STACK, "StackStatus": "DELETE_FAILED",
                      "EnableTerminationProtection": False, "CreationTime": "2026-12-22T14:20:41+00:00",
                      "Parameters": [{"ParameterKey": k, "ParameterValue": v} for k, v in p.PARAMETERS.items()]}
        self.links = {"IsTruncated": False, "PolicyRoles": [], "PolicyUsers": [], "PolicyGroups": []}
        self.inventory = [{"LogicalResourceId": k, "ResourceType": p.TYPES[k], "ResourceStatus": "DELETE_FAILED",
                           "PhysicalResourceId": arn.rsplit("/", 1)[-1]} for k, arn in ROLES.items()]
        self.inventory.append({"LogicalResourceId": "ReleaseStop", "ResourceType": p.TYPES["ReleaseStop"],
                               "ResourceStatus": "CREATE_COMPLETE", "PhysicalResourceId": POLICY})
        self.policy = {"Arn": POLICY, "AttachmentCount": 0, "PermissionsBoundaryUsageCount": 0,
                       "DefaultVersionId": "v1", "PolicyId": "exact-policy"}
        self.version = {"IsDefaultVersion": True, "VersionId": "v1"}
        self.document = c.a.resolve(BODY["Resources"]["ReleaseStop"]["Properties"]["PolicyDocument"], ACCOUNT)
        self.missing_role = "NoSuchEntity"
        self.template_as_object = False
        self.template = copy.deepcopy(BODY)
        self.deleted = False
        self.events = [
            {"StackId": STACK, "PhysicalResourceId": STACK, "LogicalResourceId": p.STACK,
             "ResourceType": "AWS::CloudFormation::Stack", "ResourceStatus": "DELETE_FAILED",
             "ClientRequestToken": c.TOKEN},
            *[{"StackId": STACK, "LogicalResourceId": k, "ResourceType": p.TYPES[k],
               "ResourceStatus": "DELETE_FAILED", "ClientRequestToken": c.TOKEN,
               "ResourceStatusReason": "not authorized: iam:DetachRolePolicy"} for k in c.RETAIN],
        ]

    def __call__(self, svc, op, *args):
        if op == "get-role":
            return err(self.missing_role)
        if self.deleted and op == "describe-stacks":
            return err("ValidationError", "DescribeStacks", "Stack with id example does not exist")
        if self.deleted and op == "get-policy":
            return err("NoSuchEntity", "GetPolicy")
        if op == "delete-stack":
            self.writes.append((svc, op, args))
            self.deleted = True
        d = {"get-caller-identity": {"Account": ACCOUNT,
             "Arn": f"arn:aws:sts::{ACCOUNT}:assumed-role/ipad-game-github-developer/{self.session}"},
             "describe-stack-events": {"StackEvents": self.events},
             "describe-stacks": {"Stacks": [self.stack]},
             "get-template": {"TemplateBody": self.template if self.template_as_object else json.dumps(self.template)},
             "list-change-sets": {"Summaries": []},
             "list-stack-resources": {"StackResourceSummaries": self.inventory},
             "get-policy": {"Policy": self.policy},
             "list-entities-for-policy": self.links,
             "list-policy-versions": {"Versions": [self.version]},
             "get-policy-version": {"PolicyVersion": {**self.version, "Document": self.document}},
             "delete-stack": {}}[op]
        return SimpleNamespace(returncode=0, stdout=json.dumps(d), stderr="")


class TestCleanup(unittest.TestCase):
    def request(self, aws, stamp=100):
        return c.request(aws, ACCOUNT, STACK, "exact-policy", stamp, now=lambda: 100)

    def denies(self, modify):
        aws = AWS()
        modify(aws)
        with self.assertRaises(ValueError):
            self.request(aws)
        self.assertEqual(aws.writes, [])

    def test_only_standard_exact_delete_then_separate_readback(self):
        aws = AWS()
        self.assertEqual(self.request(aws), "STOPPED_CLEANUP_REQUESTED")
        self.assertEqual(aws.writes, [("cloudformation", "delete-stack",
                          ("--stack-name", STACK, "--deletion-mode", "STANDARD", "--retain-resources", "StaticPublisher", "RuntimeIngest",
                           "--client-request-token", c.RETRY_TOKEN))])
        aws.session = c.CHECK
        self.assertEqual(c.read_after(aws, ACCOUNT, STACK, sleep=lambda _: None), "STOPPED_CLEANUP_CONFIRMED")

    def test_exact_aws_json_object_is_accepted_but_other_objects_are_denied(self):
        aws = AWS(c.CHECK)
        aws.template_as_object = True
        self.assertEqual(c.check(aws, ACCOUNT, c.CHECK), (STACK, POLICY, "exact-policy"))
        aws.template["Resources"] = {}
        with self.assertRaises(ValueError):
            c.check(aws, ACCOUNT, c.CHECK)
        self.assertEqual(aws.writes, [])

    def test_diagnosis_compares_without_any_write(self):
        aws = AWS(c.CHECK)
        self.assertEqual(c.diagnosis(aws, ACCOUNT),
                         ["CLEANUP_DIAG_TEMPLATE_STRING_V2", "CLEANUP_DIAG_CANDIDATES_EMPTY"])
        del aws.template["Resources"]["ReleaseStop"]["Properties"]["ManagedPolicyName"]
        self.assertEqual(c.diagnosis(aws, ACCOUNT)[0], "CLEANUP_DIAG_TEMPLATE_STRING_V1")
        aws.template = {"unexpected": "do-not-print"}
        self.assertEqual(c.diagnosis(aws, ACCOUNT)[0], "CLEANUP_DIAG_TEMPLATE_STRING_MISMATCH")
        self.assertEqual(aws.writes, [])

    def test_diagnosis_safely_classifies_service_denial(self):
        aws = AWS(c.CHECK)

        def invoke(service, operation, *args):
            if operation == "get-template":
                return err("AccessDenied", "GetTemplate")
            return aws(service, operation, *args)

        self.assertEqual(c.diagnosis(invoke, ACCOUNT),
                         ["CLEANUP_DIAG_TEMPLATE_DENIED", "CLEANUP_DIAG_CANDIDATES_EMPTY"])

    def test_after_accepted_delete_reads_only_and_reports_survivors(self):
        aws = AWS(c.CHECK)
        aws.stack["StackStatus"] = "DELETE_FAILED"

        def invoke(service, verb, *args):
            if verb == "describe-stack-events":
                events = {"StackEvents": [{"ClientRequestToken": c.TOKEN, "StackId": STACK,
                  "LogicalResourceId": "StaticPublisher", "ResourceType": p.TYPES["StaticPublisher"],
                  "ResourceStatus": "DELETE_FAILED", "ResourceStatusReason": "not authorized: iam:DeleteRole"}]}
                return SimpleNamespace(returncode=0, stdout=json.dumps(events), stderr="")
            return aws(service, verb, *args)

        self.assertEqual(c.inspect_after(invoke, ACCOUNT),
                         ["CLEANUP_AFTER_RELEASESTOP_PRESENT", "CLEANUP_AFTER_RUNTIMEINGEST_ABSENT",
                          "CLEANUP_AFTER_STACK_DELETE_FAILED", "CLEANUP_AFTER_STATICPUBLISHER_ABSENT",
                          "CLEANUP_AFTER_STATICPUBLISHER_DENIED_DELETE_ROLE"])
        self.assertEqual(aws.writes, [])

    def test_old_failure_must_be_exact_and_one_time(self):
        self.denies(lambda aws: aws.events[0].update(ClientRequestToken="other"))
        self.denies(lambda aws: aws.events.pop())
        self.denies(lambda aws: aws.events[2].update(ResourceStatusReason="not authorized: iam:DeleteRole"))
        self.denies(lambda aws: aws.events.append({**aws.events[0], "ClientRequestToken": c.RETRY_TOKEN}))
        self.denies(lambda aws: aws.inventory[0].update(ResourceStatus="DELETE_COMPLETE"))

    def test_attached(self):
        self.denies(lambda aws: aws.policy.update(AttachmentCount=1))

    def test_boundary_used(self):
        self.denies(lambda aws: aws.policy.update(PermissionsBoundaryUsageCount=1))

    def test_boundary_missing(self):
        self.denies(lambda aws: aws.policy.pop("PermissionsBoundaryUsageCount"))

    def test_boundary_pages_and_entities(self):
        self.denies(lambda aws: aws.links.update(IsTruncated=True))
        self.denies(lambda aws: aws.links.update(PolicyUsers=[{"UserId": "unexpected"}]))

    def test_different_physical_policy(self):
        self.denies(lambda aws: aws.inventory[-1].update(PhysicalResourceId="foreign"))

    def test_replacement_with_same_name(self):
        self.denies(lambda aws: aws.policy.update(PolicyId="new-object"))

    def test_only_structured_aws_codes_count(self):
        reply = err("NoSuchEntity")
        self.assertTrue(c.missing(reply, "NoSuchEntity"))
        reply.stderr = 'aws: [ERROR]: An error occurred (NoSuchEntity)'
        self.assertFalse(c.missing(reply, "NoSuchEntity"))
        reply.stderr = '{"Code":"AccessDenied","Message":"This is not NoSuchEntity"}'
        self.assertFalse(c.missing(reply, "NoSuchEntity"))
        reply.stderr = '{"Code":"AccessDenied","Code":"NoSuchEntity","Message":"ambiguous"}'
        self.assertFalse(c.missing(reply, "NoSuchEntity"))

    def test_role_denial_not_absence(self):
        self.denies(lambda aws: setattr(aws, "missing_role", "AccessDenied"))

    def test_template_and_role_and_extra_inventory(self):
        self.denies(lambda aws: aws.stack.update(RoleARN="other"))
        self.denies(lambda aws: aws.template.update(Resources={}))
        self.denies(lambda aws: aws.inventory.append({"LogicalResourceId": "Unrelated"}))

    def test_stale_or_wrong_state(self):
        with self.assertRaises(ValueError):
            self.request(AWS(), stamp=-21)
        self.denies(lambda aws: aws.stack.update(StackStatus="CREATE_COMPLETE"))
        self.denies(lambda aws: aws.stack.update(CreationTime="2026-12-23T00:30:00Z"))

    def test_scope_is_small_and_cannot_directly_delete_iam(self):
        policy = c.scoped(ACCOUNT, STACK, True)
        self.assertLessEqual(len(policy), 2048)
        for stmt in json.loads(policy)["Statement"]:
            if "iam:Delete" in str(stmt["Action"]):
                self.assertEqual(stmt["Condition"], c.a.FAS)
        self.assertNotIn('"iam:DeleteRole"', policy)
        self.assertNotIn("iam:Detach", policy)
        self.assertNotIn("iam:DeleteRolePolicy", policy)


if __name__ == "__main__":
    unittest.main()
