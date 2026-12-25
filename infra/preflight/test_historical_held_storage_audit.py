import copy
import json
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path

from account_preflight import Hold
import historical_held_storage_audit as audit
from test_held_storage_binding import event_fixture, gh_fixture
from test_stopped_storage_preview import ACCOUNT, ROOT, STACK, GUID
from stopped_storage_preview import CHANGE, RESOURCES, STACK as NAME


class HistoricalAudit(unittest.TestCase):
    def test_bound_missing_duplicates_and_partial_use_only_reads(self):
        for count, page, expected in (
            (1, None, audit.BOUND), (0, None, "FRESH_AUDIT_NOT_VISIBLE"),
            (2, None, "FRESH_AUDIT_DUPLICATE"), (0, "next", "FRESH_AUDIT_INCOMPLETE"),
        ):
            with self.subTest(expected=expected):
                doc, env, read, calls = self.fixture(count, page)
                if count == 1:
                    self.assertEqual(audit.diagnose(env, lambda *_: doc, read), expected)
                    self.assertEqual(calls, [("cloudtrail", "lookup-events"),
                                             ("cloudformation", "describe-change-set")])
                else:
                    with self.assertRaisesRegex(Hold, "^" + expected + "$"):
                        audit.diagnose(env, lambda *_: doc, read)
                    self.assertEqual(calls, [("cloudtrail", "lookup-events")])

    def test_wrong_provenance_stops_before_any_aws_call(self):
        doc, env, read, calls = self.fixture(1, None)
        for key, value in {"head_sha": "b"*40, "run_attempt": 2, "updated_at": audit.START,
                           "head_repository": {"id": 42}, "status": "in_progress"}.items():
            with self.subTest(key=key), self.assertRaisesRegex(Hold, "^HISTORICAL_PROVENANCE$"):
                audit.diagnose(env, lambda *_: doc | {key: value}, read)
        self.assertEqual(calls, [])

    def test_public_result_distinguishes_each_failed_stage_and_never_emits_raw_details(self):
        private = "secret-like payload that must not be printed"
        request_fields = {
            "STACK": "stackName",
            "NAME": "changeSetName",
            "TYPE": "changeSetType",
            "FAILURE_MODE": "onStackFailure",
            "FLAGS": "includeNestedStacks",
            "EXTRA_OPTIONS": "roleArn",
        }
        for stage, marker, aws_calls in (
            ("owner", "HISTORICAL_WORKFLOW_SCOPE_INVALID", 0),
            ("github", "HISTORICAL_GITHUB_READ_FAILED", 0),
            ("provenance", "HISTORICAL_PROVENANCE", 0),
            ("lookup", "HISTORICAL_CLOUDTRAIL_READ_FAILED", 1),
            ("record", "HISTORICAL_AUDIT_RECORD_MALFORMED", 1),
            ("duplicate_field", "HISTORICAL_AUDIT_RECORD_MALFORMED", 1),
            ("event_time", "HISTORICAL_AUDIT_RECORD_MALFORMED", 1),
            ("event_scope", "HISTORICAL_AUDIT_EVENT_MISMATCH", 1),
            *((suffix, ("HISTORICAL_AUDIT_TYPE_INVALID" if suffix == "TYPE"
                        else f"HISTORICAL_AUDIT_REQUEST_{suffix}_MISMATCH"), 1)
              for suffix in request_fields),
            ("response_scope", "HISTORICAL_AUDIT_RESPONSE_MISMATCH", 1),
            ("describe", "HISTORICAL_CLOUDFORMATION_READ_FAILED", 2),
            ("changeset", "HISTORICAL_CHANGESET_INVALID", 2),
            ("timestamp", "HISTORICAL_CHANGESET_INVALID", 2),
        ):
            with self.subTest(stage=stage):
                doc, env, read, _ = self.fixture(1, None)
                calls = []

                def get(*_):
                    if stage == "github":
                        raise Hold(private)
                    return doc | {"actor": private} if stage == "provenance" else doc

                def adapted(service, op, **kw):
                    calls.append((service, op))
                    if stage == "lookup" and service == "cloudtrail":
                        raise OSError(private)
                    if stage == "describe" and service == "cloudformation":
                        raise Hold(private)
                    if stage == "record" and service == "cloudtrail":
                        return {"Events": [{"CloudTrailEvent": private}]}
                    if service == "cloudtrail" and stage in {
                        "duplicate_field", "event_time", "event_scope", "response_scope", *request_fields
                    }:
                        original = read(service, op, **kw)
                        row = original["Events"][0]
                        value = json.loads(row["CloudTrailEvent"])
                        if stage == "duplicate_field":
                            row["CloudTrailEvent"] = '{"a":1,"a":2}'
                            return original
                        if stage == "event_time":
                            value["eventTime"] = private
                        if stage == "event_scope":
                            value["userIdentity"]["arn"] = private
                        if stage in request_fields:
                            value["requestParameters"][request_fields[stage]] = private
                        if stage == "response_scope":
                            value["responseElements"]["id"] = private
                        row["CloudTrailEvent"] = json.dumps(value)
                        return original
                    if stage == "changeset" and service == "cloudformation":
                        return read(service, op, **kw) | {"ChangeSetName": private}
                    if stage == "timestamp" and service == "cloudformation":
                        return read(service, op, **kw) | {"CreationTime": private}
                    return read(service, op, **kw)

                if stage == "owner":
                    env.pop("GITHUB_ACTOR_ID")
                out = StringIO()
                with redirect_stdout(out):
                    self.assertEqual(audit.main(lambda _: audit.diagnose(env, get, adapted)), 2)
                self.assertEqual(out.getvalue(), marker + "\n")
                self.assertEqual(len(calls), aws_calls)
                if stage in {"event_scope", "response_scope", *request_fields}:
                    with self.assertRaisesRegex(Hold, "^FRESH_AUDIT_SCOPE$"):
                        audit.binding.aws_binding(adapted, ACCOUNT, audit.RUN, audit.ATTEMPT,
                                                 tuple(map(audit.binding.aws_stamp, (audit.START, audit.END))))

    def test_incomplete_and_contradictory_types_do_not_promote_to_apply_evidence(self):
        for overrides, expected, reads in (
            ({}, "TYPE_MISSING_HELD_REPORT_ONLY", 2),
            ({"ChangeSetType": "CREATE"}, "TYPE_ALTERNATE_HELD_REPORT_ONLY", 2),
            ({"changeSetType": "UPDATE"}, "AUDIT_TYPE_NON_CREATE", 1),
            ({"changeSetType": "IMPORT"}, "AUDIT_TYPE_NON_CREATE", 1),
            ({"changeSetType": "CREATE", "ChangeSetType": "UPDATE"}, "AUDIT_TYPE_CONFLICT", 1),
            ({"changeSetType": None}, "AUDIT_TYPE_INVALID", 1),
        ):
            with self.subTest(expected=expected):
                doc, env, read, calls = self.fixture(1, None)

                def adapted(service, op, **kw):
                    result = read(service, op, **kw)
                    if service == "cloudtrail":
                        event = json.loads(result["Events"][0]["CloudTrailEvent"])
                        event["requestParameters"].pop("changeSetType")
                        event["requestParameters"].update(overrides)
                        result["Events"][0]["CloudTrailEvent"] = json.dumps(event)
                    return result

                out = StringIO()
                with redirect_stdout(out):
                    self.assertEqual(audit.main(lambda _: audit.diagnose(env, lambda *_: doc, adapted)), 2)
                self.assertEqual(out.getvalue(), "HISTORICAL_" + expected + "\n")
                self.assertEqual(len(calls), reads)

    def test_reports_only_an_exact_held_add_diff(self):
        for replacement in (
            {"NextToken": "next"}, {"ExecutionStatus": "EXECUTE_COMPLETE"},
            {"Changes": []}, {"OnStackFailure": "ROLLBACK"}, {"DeploymentMode": "REVERT_DRIFT"},
        ):
            with self.subTest(replacement=replacement):
                doc, env, read, calls = self.fixture(1, None)
                def adapted(service, op, **kw):
                    result = read(service, op, **kw)
                    return result | replacement if service == "cloudformation" else result
                with self.assertRaisesRegex(Hold, "^HISTORICAL_HELD_REPORT_UNCONFIRMED$"):
                    audit.diagnose(env, lambda *_: doc, adapted)
                self.assertEqual(len(calls), 2)

    def test_workflow_has_only_the_expected_aws_read_grants(self):
        workflow = Path(__file__).resolve().parents[2] / (
            ".github/workflows/aws-held-storage-first-audit-diagnostic.yml")
        script = workflow.read_text()
        for forbidden in ["pull_request", "CreateChangeSet", "ExecuteChangeSet", "DeleteChangeSet", "inputs:"]:
            self.assertNotIn(forbidden, script)
        for required in ["workflow_dispatch:", "github.actor_id == '51231871'", "refs/heads/main",
                         "cloudtrail:LookupEvents", "cloudformation:DescribeChangeSet",
                         "role-duration-seconds: 900", "aws-region: ap-northeast-1"]:
            self.assertIn(required, script)

    def fixture(self, count, page):
        env = dict(GITHUB_REPOSITORY="muririn/ipad-game-platform", GITHUB_REPOSITORY_ID="1499292716",
                   GITHUB_ACTOR_ID="51231871", GITHUB_TRIGGERING_ACTOR="muririn",
                   GITHUB_EVENT_NAME="workflow_dispatch", GITHUB_REF="refs/heads/main",
                   GITHUB_SHA="a"*40, AUDIT_GITHUB_TOKEN="fixture", EXPECTED_ACCOUNT=ACCOUNT)
        doc = gh_fixture() | dict(id=audit.RUN, run_attempt=audit.ATTEMPT, head_sha=audit.HEAD,
                                  run_started_at=audit.START, updated_at=audit.END)
        change = f"{CHANGE}-{audit.RUN}-{audit.ATTEMPT}"
        cid = ROOT + f"changeSet/{change}/{GUID}"
        event = copy.deepcopy(event_fixture())
        event["requestParameters"].update(clientToken=f"held-storage-{audit.RUN}-{audit.ATTEMPT}",
                                          changeSetName=change)
        event.update(eventTime=audit.START, responseElements={"id": cid})
        calls = []

        def read(service, op, **params):
            calls.append((service, op))
            if (service, op) == ("cloudtrail", "lookup-events"):
                self.assertEqual((params["StartTime"], params["EndTime"]), (audit.START, audit.END))
                return {"Events": [{"CloudTrailEvent": json.dumps(event)}] * count, "NextToken": page}
            self.assertEqual((service, op, params), ("cloudformation", "describe-change-set", {"ChangeSetName": cid}))
            return {"StackId": STACK, "StackName": NAME, "ChangeSetId": cid, "ChangeSetName": change,
                    "CreationTime": audit.START, "Status": "CREATE_COMPLETE", "ExecutionStatus": "AVAILABLE",
                    "OnStackFailure": "DO_NOTHING", "Changes": [
                        {"Type": "Resource", "ResourceChange": {"Action": "Add",
                         "LogicalResourceId": logical, "ResourceType": kind}}
                        for logical, kind in RESOURCES.items()]}

        return doc, env, read, calls


if __name__ == "__main__":
    unittest.main()
