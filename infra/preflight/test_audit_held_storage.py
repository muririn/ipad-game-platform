import copy
import json
from unittest import TestCase, main
from unittest.mock import Mock, patch

import account_preflight as guard
import audit_held_storage as audit
from test_stopped_storage_preview import ACCOUNT, STACK, CHANGE, fake, fixture


def gh():
    actor = {"id": audit.OWNER_ID, "login": "muririn"}
    repo = {"id": audit.REPO_ID}
    return {"id": audit.RUN, "run_attempt": audit.ATTEMPT, "workflow_id": audit.WORKFLOW,
            "path": audit.SOURCE_PATH, "head_branch": "main", "head_sha": audit.SOURCE_SHA,
            "event": "workflow_dispatch", "status": "completed", "conclusion": "success",
            "repository": repo, "head_repository": repo, "actor": actor, "triggering_actor": actor}


def event():
    return {"eventName": "CreateChangeSet", "eventSource": "cloudformation.amazonaws.com",
            "awsRegion": "ap-northeast-1", "recipientAccountId": ACCOUNT,
            "eventTime": "2026-12-23T15:24:16Z", "userIdentity": {
                "arn": f"arn:aws:sts::{ACCOUNT}:assumed-role/ipad-game-github-developer/ipad-game-storage-preview"},
            "requestParameters": {"clientToken": f"held-storage-{audit.RUN}-{audit.ATTEMPT}",
                                  "stackName": audit.storage.STACK, "changeSetName": audit.storage.CHANGE,
                                  "changeSetType": "CREATE", "importExistingResources": False},
            "responseElements": {"id": CHANGE, "stackId": STACK}}


def audit_rows(*items):
    return {"Events": [{"CloudTrailEvent": json.dumps(x)} for x in items]}


class HeldAuditTest(TestCase):
    def test_exact_preview_only(self):
        template, *_ = fixture()
        rows = fake(template)
        rows["get-caller-identity"]["Arn"] = f"arn:aws:sts::{ACCOUNT}:assumed-role/ipad-game-github-developer/{audit.SESSION}"
        rows["lookup-events"] = audit_rows(event())
        invoke = Mock(side_effect=lambda _, op, *args: rows[op])
        self.assertEqual(audit.audit(ACCOUNT, template, gh(), invoke), "HELD_STORAGE_AUDIT_BOUND_FIVE_ADD_NO_EXECUTE")
        self.assertEqual([x.args[1] for x in invoke.call_args_list],
                         ["get-caller-identity", "lookup-events", "describe-change-set",
                          "get-template", "describe-stacks", "list-stack-resources"])
        for x in invoke.call_args_list[2:]:
            self.assertTrue(STACK in x.args or CHANGE in x.args)
        rows["list-stack-resources"]["StackResourceSummaries"].append({"found": True})
        with self.assertRaisesRegex(guard.Hold, "STACK_RESOURCE"):
            audit.audit(ACCOUNT, template, gh(), invoke)

    def test_rejected_github_provenance_does_not_read_aws(self):
        for key, val in (("event", "pull_request"), ("run_attempt", 2), ("head_sha", "other"),
                         ("repository", {"id": 25}), ("head_repository", {"id": 25}), ("path", "other"),
                         ("triggering_actor", {"id": 25}), ("conclusion", "failure")):
            doc = gh() | {key: val}
            m = Mock()
            with self.subTest(key=key), self.assertRaisesRegex(guard.Hold, "GITHUB_PROVENANCE"):
                audit.audit(ACCOUNT, {}, doc, m)
            m.assert_not_called()

    def test_same_token_must_bind_one_successful_event_only(self):
        x = event()
        self.assertEqual(audit.bound_ids(audit_rows(x), ACCOUNT), (CHANGE, STACK))
        x_without_stack = copy.deepcopy(x)
        del x_without_stack["responseElements"]["stackId"]
        self.assertEqual(audit.bound_ids(audit_rows(x_without_stack), ACCOUNT), (CHANGE, None))
        for data in (audit_rows(), audit_rows(x, x), {**audit_rows(x), "NextToken": "pending"},
                     audit_rows(x | {"errorCode": "AccessDenied"}),
                     audit_rows(x | {"eventTime": "2026-12-23T15:29:16Z"}),
                     audit_rows(x | {"responseElements": {"stackId": STACK}}),
                     audit_rows(x | {"requestParameters": x["requestParameters"] | {"importExistingResources": True}}),
                     audit_rows(x | {"userIdentity": {"arn": "other"}})):
            with self.assertRaises(guard.Hold):
                audit.bound_ids(data, ACCOUNT)

    def test_execute_or_delete_is_denied_before_cli(self):
        for action in ("execute-change-set", "delete-change-set", "delete-stack", "create-change-set"):
            with patch.object(audit.subprocess, "run") as invoke, self.assertRaisesRegex(guard.Hold, "AUDIT_ONLY"):
                audit.call("cloudformation", action)
            invoke.assert_not_called()


if __name__ == "__main__":
    main()
