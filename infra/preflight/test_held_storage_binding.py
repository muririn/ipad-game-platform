import json
import unittest

from account_preflight import Hold
from audit_held_storage import stamp
import held_storage_binding as b
from test_stopped_storage_preview import ACCOUNT, GUID, ROOT, STACK
from stopped_storage_preview import CHANGE, REGION, STACK as NAME

SHA = "a" * 40
CID = ROOT + f"changeSet/{CHANGE}-42-2/{GUID}"
START = "2026-12-25T07:57:00Z"
END = "2026-12-25T08:00:00Z"
NOW = stamp("2026-12-25T08:05:00Z")


def gh_fixture():
    owner = {"id": b.OWNER_ID, "login": "muririn"}
    repo = {"id": b.REPO_ID}
    return {"id": 42, "run_attempt": 2, "path": b.PREVIEW, "head_branch": "main", "head_sha": SHA,
            "event": "workflow_dispatch", "status": "completed", "conclusion": "success", "repository": repo,
            "head_repository": repo, "actor": owner, "triggering_actor": owner, "run_started_at": START,
            "updated_at": END}


def event_fixture():
    return dict(eventSource="cloudformation.amazonaws.com", eventName="CreateChangeSet", recipientAccountId=ACCOUNT,
                awsRegion=REGION, eventTime="2026-12-25T07:58:00Z",
                userIdentity={"arn": f"arn:aws:sts::{ACCOUNT}:assumed-role/ipad-game-github-developer/ipad-game-storage-preview"},
                requestParameters=dict(clientToken="held-storage-42-2", stackName=STACK, changeSetName=f"{CHANGE}-42-2",
                                       changeSetType="CREATE", onStackFailure="DO_NOTHING"),
                responseElements={"id": CID})


class Binding(unittest.TestCase):
    def github(self, doc, main=SHA, now=NOW):
        def get(url):
            if url == f"{b.API}/git/ref/heads/main":
                return {"ref": "refs/heads/main", "object": {"type": "commit", "sha": main}}
            self.assertEqual(url, f"{b.API}/actions/runs/42/attempts/2")
            return doc
        return b.run_binding(get, SHA, 42, 2, now)

    def aws(self, events, *, next_token=None, stack=STACK, prove_create=None):
        def read(service, op, **kw):
            if op == "lookup-events":
                self.assertEqual((service, kw["StartTime"], kw["EndTime"]), ("cloudtrail", START, END))
                return {"Events": [{"CloudTrailEvent": json.dumps(e)} for e in events], "NextToken": next_token}
            self.assertEqual((service, op, kw), ("cloudformation", "describe-change-set", {"ChangeSetName": CID}))
            return dict(StackId=stack, StackName=NAME, ChangeSetId=CID, ChangeSetName=f"{CHANGE}-42-2",
                        CreationTime="2026-12-25T07:58:00.350000+00:00")
        return b.aws_binding(read, ACCOUNT, 42, 2, (stamp(START), stamp(END)), prove_create=prove_create)

    def test_complete_binding_without_optional_cloudtrail_stack_id(self):
        self.assertEqual(self.github(gh_fixture()), (stamp(START), stamp(END)))
        self.assertEqual(self.aws([event_fixture()]), (STACK, CID))

    def test_github_rejects_replaced_main_stale_ref_fork_and_incomplete_run(self):
        for args in (
            {"doc": gh_fixture(), "main": "b" * 40},
            {"doc": gh_fixture(), "now": stamp("2026-12-25T08:35:00Z")},
            {"doc": gh_fixture() | {"head_repository": {"id": 111}}},
            {"doc": gh_fixture() | {"run_attempt": 1}},
            {"doc": gh_fixture() | {"conclusion": None}},
        ):
            with self.subTest(args=args), self.assertRaises(Hold):
                self.github(**args)

    def test_post_failure_diagnostics_distinguish_empty_unrelated_and_duplicate(self):
        unrelated = event_fixture()
        unrelated["requestParameters"]["clientToken"] = "unrelated"
        for events, next_token, marker in (
            ([], None, "FRESH_AUDIT_NOT_VISIBLE"),
            ([unrelated], None, "FRESH_AUDIT_NOT_VISIBLE"),
            ([event_fixture(), event_fixture()], None, "FRESH_AUDIT_DUPLICATE"),
            ([], "next-page", "FRESH_AUDIT_INCOMPLETE"),
        ):
            with self.subTest(marker=marker):
                calls = []

                def read(service, op, **kwargs):
                    calls.append((service, op))
                    self.assertEqual((service, op), ("cloudtrail", "lookup-events"))
                    return {"Events": [{"CloudTrailEvent": json.dumps(e)} for e in events],
                            "NextToken": next_token}

                with self.assertRaisesRegex(Hold, "^" + marker + "$"):
                    b.aws_binding(read, ACCOUNT, 42, 2, (stamp(START), stamp(END)))
                self.assertEqual(calls, [("cloudtrail", "lookup-events")])

    def test_aws_rejects_paginated_denied_old_or_mismatched_proof(self):
        wrong_type = event_fixture()
        wrong_type["requestParameters"]["changeSetType"] = "UPDATE"
        mismatched = event_fixture()
        mismatched["responseElements"]["stackId"] = STACK.replace(GUID, "99999999-9999-9999-9999-999999999999")
        for args in (
            {"events": [event_fixture()], "next_token": "more"},
            {"events": [event_fixture() | {"errorCode": "AccessDenied"}]},
            {"events": [event_fixture() | {"eventTime": "2026-12-25T07:56:59Z"}]},
            {"events": [wrong_type]}, {"events": [mismatched]},
        ):
            with self.subTest(args=args), self.assertRaises(Hold):
                self.aws(**args)

    def test_absent_type_needs_create_receipt_but_explicit_bad_type_cannot_use_it(self):
        event = event_fixture()
        req = event["requestParameters"]
        target = req["stackName"]
        del req["changeSetType"]
        with self.assertRaises(Hold):
            self.aws([event])
        seen = []
        self.assertEqual(self.aws([event], prove_create=lambda *values: seen.append(values)), (STACK, CID))
        self.assertEqual(seen, [(target, STACK, CID)])

        def invalid(_target, _stack, _cid):
            raise Hold("RECEIPT_REJECTED")

        with self.assertRaisesRegex(Hold, "^RECEIPT_REJECTED$"):
            self.aws([event], prove_create=invalid)
        for issue in ({"ChangeSetType": "CREATE"}, {"changeSetType": None}, {"changeSetType": "UPDATE"},
                      {"changeSetType": "IMPORT"}, {"changeSetType": "CREATE", "ChangeSetType": "UPDATE"}):
            event["requestParameters"] = req | issue
            with self.subTest(issue=issue), self.assertRaises(Hold):
                self.aws([event], prove_create=lambda *_: self.fail("receipt not allowed"))

    def test_every_other_preview_needs_independent_proof(self):
        old = ROOT + f"changeSet/{CHANGE}/{GUID}"
        rows = [dict(StackName=NAME, StackId=STACK, ChangeSetId=i, Status="CREATE_COMPLETE",
                     ExecutionStatus="AVAILABLE") for i in (CID, old)]
        def read(service, op, **kw):
            self.assertEqual((service, op, kw), ("cloudformation", "list-change-sets", {"StackName": STACK}))
            return {"Summaries": rows}
        with self.assertRaises(Hold):
            b.verify_inventory(read, STACK, CID)
        b.verify_inventory(read, STACK, CID, proven_old=(old,))
        rows[1]["ExecutionStatus"] = "EXECUTE_IN_PROGRESS"
        with self.assertRaises(Hold):
            b.verify_inventory(read, STACK, CID, proven_old=(old,))


if __name__ == "__main__":
    unittest.main()
