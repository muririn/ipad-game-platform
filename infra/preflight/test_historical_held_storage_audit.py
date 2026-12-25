import copy
import json
import unittest
from pathlib import Path

from account_preflight import Hold
import historical_held_storage_audit as audit
from test_held_storage_binding import event_fixture, gh_fixture
from test_stopped_storage_preview import ACCOUNT, ROOT, STACK, GUID
from stopped_storage_preview import CHANGE, STACK as NAME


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
                    "CreationTime": audit.START}

        return doc, env, read, calls


if __name__ == "__main__":
    unittest.main()
