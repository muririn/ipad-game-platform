import json
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

import apply_stopped_release as a

ACCOUNT = "000000000000"
STACK = a.cf_arn(ACCOUNT) + "stack/" + a.p.STACK + "/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
OLD = a.cf_arn(ACCOUNT) + "changeSet/" + a.p.OLD + "/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
NEW = a.cf_arn(ACCOUNT) + "changeSet/" + a.p.CHANGE + "/cccccccc-cccc-cccc-cccc-cccccccccccc"
IDS = {a.p.OLD: OLD, a.p.CHANGE: NEW}
NOW = 1797951600
FRESH = dict(checked_at=str(NOW), now=lambda: NOW)

def response(body=None, error=None):
    return SimpleNamespace(returncode=0 if error is None else 254,
                           stdout=json.dumps(body), stderr="" if error is None else error)

class ApplyTests(unittest.TestCase):
    def test_bootstrap_scope_is_exact_and_small_enough_for_sts(self):
        text = a.policy_for(ACCOUNT, STACK, a.template(), execute=True)
        self.assertLessEqual(len(text), 2048)
        scopes = json.loads(text)["Statement"]
        self.assertTrue(all("*" not in str(s["Resource"]) for s in scopes))
        self.assertNotIn("iam:PassRole", text)
        self.assertNotIn("s3:", text)
        self.assertNotIn("cloudformation:CreateChangeSet", text)
        execute, = [s for s in scopes if s["Action"] == "cloudformation:ExecuteChangeSet"]
        self.assertEqual(execute["Resource"], STACK)
        self.assertEqual(execute["Condition"], {"StringEquals": {"cloudformation:ChangeSetName": a.p.CHANGE}})
        writes = [s for s in scopes if "iam:CreateRole" in s["Action"] or "iam:AttachRolePolicy" in s["Action"]]
        self.assertEqual(len(writes), 2)
        for s in writes:
            self.assertEqual(s["Condition"]["StringEquals"]["aws:CalledViaLast"], "cloudformation.amazonaws.com")
        inspect = a.policy_for(ACCOUNT, STACK.rsplit("/", 1)[0] + "/*", a.template(), execute=False)
        self.assertNotIn("ExecuteChangeSet", inspect)
        self.assertNotIn("iam:CreateRole", inspect)
        bare = [f"arn:aws:iam::{ACCOUNT}:role/ipad-game-static-publisher",
                f"arn:aws:iam::{ACCOUNT}:role/ipad-game-runtime-ingest"]
        added = [s for s in json.loads(inspect)["Statement"] if s["Action"] == "iam:GetRole"]
        self.assertEqual(added, [{"Action":"iam:GetRole","Effect":"Allow","Resource":bare}])
        self.assertTrue(all(b not in text for b in bare))
        with self.assertRaises(ValueError):
            a.policy_for(ACCOUNT, STACK.rsplit("/", 1)[0] + "/*", a.template(), execute=True)

    def test_matching_historical_preview_windows_only(self):
        self.assertTrue(a.window_ok(a.p.CHANGE, "2026-12-22T14:44:28+00:00"))
        self.assertFalse(a.window_ok(a.p.CHANGE, "2026-12-22T14:20:45+00:00"))
        self.assertFalse(a.window_ok(a.p.OLD, "2026-12-22T14:20:45"))
        self.assertFalse(a.window_ok(a.p.OLD, None))

    def test_absence_requires_iam_nosuchentity_not_generic_denial(self):
        roles, stop = a.iam_targets(ACCOUNT, a.template())
        for denied in ("(AccessDenied)", "not found", "(ExpiredToken)"):
            self.assertFalse(a.absence(Mock(return_value=response(error=denied)), roles, stop))
        self.assertTrue(a.absence(Mock(return_value=response(error="(NoSuchEntity)")), roles, stop))

    def test_changed_target_and_missing_freshness_block_before_any_write(self):
        invoke = Mock()
        with patch.object(a, "candidate", return_value=(STACK, IDS)):
            self.assertEqual(a.apply(invoke, ACCOUNT, STACK, OLD, OLD, **FRESH), "HOLD_BINDING_CHANGED")
            self.assertEqual(a.apply(invoke, ACCOUNT, STACK, OLD, NEW,
                                     checked_at=str(NOW), now=lambda: NOW+121), "HOLD_IAM_ABSENCE_NOT_FRESH")
        invoke.assert_not_called()

    def attempt(self, invoked, stopped):
        call = Mock(side_effect=invoked)
        with (patch.object(a, "candidate", return_value=(STACK, IDS)),
              patch.object(a, "absence", return_value=True),
              patch.object(a, "stopped_readback", return_value=stopped),
              patch.object(a, "old_preview_retired", return_value=True)):
            result = a.apply(call, ACCOUNT, STACK, OLD, NEW, sleep=Mock(), **FRESH)
        return result, [c.args for c in call.call_args_list]

    def test_failure_does_not_execute_again_or_create_delete_anything(self):
        result, calls = self.attempt([response(error="(AccessDenied)")], False)
        self.assertEqual(result, "HOLD_APPLY_RESULT_UNKNOWN")
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][:2], ("cloudformation", "execute-change-set"))
        self.assertIn(NEW, calls[0])
        self.assertNotIn(OLD, calls[0])

    def test_completion_without_both_stop_readbacks_does_not_pass(self):
        ok = response({"Stacks":[{"StackId": STACK, "StackStatus":"CREATE_COMPLETE"}]})
        self.assertEqual(self.attempt([response({}), ok], False)[0], "HOLD_APPLIED_READBACK")
        self.assertEqual(self.attempt([response({}), ok], True)[0], "STOPPED_BOOTSTRAP_CREATED_AND_VERIFIED")

    def test_audit_binds_reviewed_run_ids_and_rejects_ambiguity(self):
        def event(name, digest, cid):
            return {"CloudTrailEvent":json.dumps({
                "eventSource":"cloudformation.amazonaws.com","eventName":"CreateChangeSet",
                "awsRegion":a.p.REGION,"recipientAccountId":ACCOUNT,
                "eventTime":"2026-12-22T14:20:40Z" if name == a.p.OLD else "2026-12-22T14:44:24Z",
                "userIdentity":{"arn":f"arn:aws:sts::{ACCOUNT}:assumed-role/ipad-game-github-developer/{a.p.SESSION}"},
                "requestParameters":{"changeSetName":name,"stackName":a.p.STACK,"changeSetType":"CREATE",
                                     "clientToken":"stopped-"+digest[:32]},
                "responseElements":{"id":cid,"stackId":STACK}})}
        first = event(a.p.OLD, a.p.OLD_DIGEST, OLD)
        def changed_type(type_value, *, omit=False, id_value=NEW):
            item = json.loads(event(a.p.CHANGE, a.p.DIGEST, id_value)["CloudTrailEvent"])
            if omit:
                del item["requestParameters"]["changeSetType"]
            else:
                item["requestParameters"]["changeSetType"] = type_value
            return {"CloudTrailEvent": json.dumps(item)}
        def altered_response(**response_body):
            item = json.loads(event(a.p.CHANGE, a.p.DIGEST, NEW)["CloudTrailEvent"])
            item["responseElements"] = response_body
            return {"CloudTrailEvent": json.dumps(item)}
        for second, expected in (([event(a.p.CHANGE,a.p.DIGEST,NEW)], True),
                                 ([altered_response(id=NEW)], True),
                                 ([altered_response(id=NEW, stackId=OLD)], False),
                                 ([altered_response(id=NEW, Id=OLD)], False),
                                 ([altered_response(stackId=STACK)], False),
                                 ([changed_type(None, omit=True)], True),
                                 ([changed_type("UPDATE")], False),
                                 ([changed_type(None, omit=True, id_value=OLD)], False),
                                 ([event(a.p.CHANGE,a.p.DIGEST,OLD)], False),
                                 ([event(a.p.CHANGE,a.p.DIGEST,NEW)] * 2, False), ([],False)):
            call = Mock(side_effect=[response({"Events":[first]}), response({"Events":second})])
            self.assertEqual(a.audit_binding(call, ACCOUNT, STACK, IDS), expected)

    def test_audit_diagnostics_reports_only_fields_for_both_versions(self):
        first = {"eventSource":"cloudformation.amazonaws.com","eventName":"CreateChangeSet",
                 "awsRegion":a.p.REGION,"recipientAccountId":ACCOUNT,
                 "eventTime":"2026-12-22T14:20:40Z","requestParameters":{
                     "changeSetName":a.p.OLD,"stackName":a.p.STACK,"changeSetType":"CREATE",
                     "clientToken":"REDACT-BOGUS"}}
        outcomes = []
        call = Mock(side_effect=[response({"Events":[{"CloudTrailEvent":json.dumps(first)}]}),
                                 response({"Events":[]})])
        self.assertFalse(a.audit_binding(call, ACCOUNT, STACK, IDS, findings=outcomes))
        self.assertEqual(outcomes, ["AUDIT_V1_FIELD_TOKEN_DIFFERENT", "AUDIT_V1_ADDITIONAL_ACTOR_MISSING",
                                    "AUDIT_V1_ADDITIONAL_RETURNED_CANDIDATE_ID_MISSING", "AUDIT_V2_NO_EVENT"])
        self.assertNotIn("REDACT-BOGUS", " ".join(outcomes))

    def test_old_preview_removal_requires_complete_inventory(self):
        new = {"ChangeSetId":NEW,"ChangeSetName":a.p.CHANGE,"StackId":STACK}
        old = {"ChangeSetId":OLD,"ChangeSetName":a.p.OLD,"StackId":STACK}
        for result, expected in (({"Summaries":[new]}, True), ({"Summaries":[]}, True),
                                 ({"Summaries":[new,old]}, False), ({"Summaries":[],"NextToken":"x"},False)):
            self.assertEqual(a.old_preview_retired(Mock(return_value=response(result)), STACK, NEW), expected)

    def test_actual_readback_contract_checks_both_latches_and_trust(self):
        body = a.template()
        roles, stop = a.iam_targets(ACCOUNT, body)
        def fixtures(other_policy=False, drift_trust=False):
            yield response({"StackResourceSummaries":[{"LogicalResourceId": k,
                            "ResourceType": t,"ResourceStatus":"CREATE_COMPLETE"} for k,t in a.p.TYPES.items()]})
            yield response({"Policy":{"Arn":stop,"AttachmentCount":2,"DefaultVersionId":"v1"}})
            yield response({"PolicyVersion":{"IsDefaultVersion":True,"Document":
                a.resolve(body["Resources"]["ReleaseStop"]["Properties"]["PolicyDocument"], ACCOUNT)}})
            for key, arn in roles.items():
                props = body["Resources"][key]["Properties"]
                trust = a.resolve(props["AssumeRolePolicyDocument"], ACCOUNT)
                if drift_trust and key == "RuntimeIngest":
                    trust = {}
                yield response({"Role":{"Arn":arn,"MaxSessionDuration":3600,"AssumeRolePolicyDocument":trust}})
                yield response({"AttachedPolicies":[{"PolicyArn":"unexpected" if other_policy
                                                    and key == "RuntimeIngest" else stop}]})
                yield response({"PolicyNames":[props["Policies"][0]["PolicyName"]]})
                yield response({"PolicyDocument": a.resolve(props["Policies"][0]["PolicyDocument"], ACCOUNT)})
        for flags, expected in (({}, True), ({"other_policy": True}, False), ({"drift_trust": True}, False)):
            with self.subTest(flags=flags):
                self.assertEqual(a.stopped_readback(Mock(side_effect=fixtures(**flags)), ACCOUNT, body, STACK), expected)

    def test_diagnostic_redacts_cli_error_and_disallows_execute(self):
        raw = "private-test-identifier"
        def fail(invoke, account, mark, findings):
            mark("AUDIT_V2_LOOKUP")
            invoke("cloudtrail", "lookup-events")
            raise ValueError(raw)
        with patch.object(a, "discover", side_effect=fail):
            run = Mock(return_value=response(error="(AccessDenied) " + raw))
            self.assertEqual(a.diagnose(run, ACCOUNT), "HOLD_DIAGNOSTIC_AUDIT_V2_LOOKUP_LOOKUP_EVENTS_DENIED")
        def forbidden(invoke, account, mark, findings):
            invoke("cloudformation", "execute-change-set")
        with patch.object(a, "discover", side_effect=forbidden):
            run = Mock()
            self.assertTrue(a.diagnose(run, ACCOUNT).startswith("HOLD"))
            run.assert_not_called()
        workflow = (a.p.SOURCE.parents[3] / ".github/workflows/aws-apply-reviewed-stopped-bootstrap.yml").read_text()
        self.assertEqual(workflow.count("if: inputs.confirmation == 'APPLY-STOPPED-51085913767'"), 3)
        self.assertEqual(workflow.count("if: inputs.confirmation == 'DIAGNOSE-STOPPED-51085913767'"), 1)

    def test_failed_apply_readback_is_read_only_and_redacts_aws_reasons(self):
        identity = {"Account":ACCOUNT, "Arn":
                    f"arn:aws:sts::{ACCOUNT}:assumed-role/ipad-game-github-developer/{a.INSPECT}"}
        call = Mock(side_effect=[response(identity), response([[STACK,"ROLLBACK_COMPLETE"]]),
                                 response({"StackEvents":[{"StackId":STACK,"LogicalResourceId":"ReleaseStop",
                                    "ResourceType":"AWS::IAM::ManagedPolicy","ResourceStatus":"CREATE_FAILED",
                                    "ResourceStatusReason":"not authorized to perform iam:CreatePolicy on private"}]}),
                                 response(error="(NoSuchEntity)"),response(error="(NoSuchEntity)"),
                                 response(error="(NoSuchEntity)")])
        result = a.readback_after_failed_apply(call, ACCOUNT)
        self.assertIn("READBACK_STACK_ROLLBACK_COMPLETE", result)
        self.assertIn("READBACK_RELEASESTOP_CREATE_FAILED_DENIED_CREATE_POLICY", result)
        self.assertIn("READBACK_RELEASESTOP_ABSENT", result)
        self.assertIn("READBACK_STATICPUBLISHER_ABSENT", result)
        self.assertNotIn("private", " ".join(result))
        self.assertEqual([c.args[1] for c in call.call_args_list],
                         ["get-caller-identity", "list-stacks", "describe-stack-events",
                          "get-role", "get-role", "get-policy"])
        from pathlib import Path
        workflow = (a.p.SOURCE.parents[3] / ".github/workflows/aws-apply-reviewed-stopped-bootstrap.yml").read_text()
        self.assertEqual(workflow.count("if: inputs.confirmation == 'APPLY-STOPPED-51085913767'"), 3)
        self.assertEqual(workflow.count("if: inputs.confirmation == 'READBACK-STOPPED-51085913767'"), 1)

    def test_readback_confirms_rollback_blocker_and_unused_stop_policy(self):
        identity = {"Account":ACCOUNT, "Arn":
                    f"arn:aws:sts::{ACCOUNT}:assumed-role/ipad-game-github-developer/{a.INSPECT}"}
        _, stop = a.iam_targets(ACCOUNT, a.template())
        call = Mock(side_effect=[response(identity), response([[STACK,"ROLLBACK_FAILED"]]),
                                 response({"StackEvents":[{"StackId":STACK,"LogicalResourceId":"ReleaseStop",
                                    "ResourceType":"AWS::IAM::ManagedPolicy","ResourceStatus":"DELETE_FAILED",
                                    "ResourceStatusReason":"not authorized to perform iam:DeletePolicy on private"}]}),
                                 response(error="(NoSuchEntity)"),response(error="(NoSuchEntity)"),
                                 response({"Policy":{"Arn":stop,"AttachmentCount":0}}),
                                 response({"PolicyGroups":[],"PolicyUsers":[],"PolicyRoles":[]})])
        result = a.readback_after_failed_apply(call, ACCOUNT)
        self.assertIn("READBACK_STACK_ROLLBACK_FAILED", result)
        self.assertIn("READBACK_RELEASESTOP_DELETE_FAILED_DENIED_DELETE_POLICY", result)
        self.assertIn("READBACK_RELEASESTOP_ATTACHMENTS_NONE", result)
        self.assertIn("READBACK_RELEASESTOP_PRESENT", result)
        self.assertNotIn("private", " ".join(result))

    def test_fails_closed_for_nested_or_substituted_stack(self):
        with self.assertRaises(ValueError):
            a.policy_for(ACCOUNT, STACK.replace(a.p.STACK, "unexpected"), a.template(), execute=True)

if __name__ == "__main__":
    unittest.main()
