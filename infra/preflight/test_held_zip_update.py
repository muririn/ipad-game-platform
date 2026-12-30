from copy import deepcopy
import unittest
from unittest.mock import patch

from account_preflight import Hold
import held_zip_update as u
from test_stopped_storage_preview import ACCOUNT, GUID, ROOT, STACK

NAME = u.change_name("123456", "1")
CHANGE = ROOT + f"changeSet/{NAME}/{GUID}"


def report():
    return dict(ChangeSetName=NAME, ChangeSetId=CHANGE, StackName=u.storage.STACK, StackId=STACK,
                Status="CREATE_COMPLETE", ExecutionStatus="AVAILABLE", Changes=[
                    {"Type": "Resource", "ResourceChange": {"LogicalResourceId": k, "ResourceType": t, "Action": "Add"}}
                    for k, t in u.plan.ADD.items()])


class Update(unittest.TestCase):
    def test_exact_two_additions(self):
        u.verify_report(ACCOUNT, STACK, NAME, CHANGE, report())
        u.verify_inventory({"Summaries": []}, STACK)
        u.verify_inventory({"Summaries": [report()]}, STACK, NAME, CHANGE)

    def test_no_removal_replacement_redirect_other_stack_or_extra_item(self):
        for key, val in (("Action", "Remove"), ("Action", "Modify"), ("Replacement", "True"),
                         ("LogicalResourceId", "Data"), ("ChangeSetId", "child"), ("PhysicalResourceId", "already-exists")):
            r = report()
            r["Changes"][0]["ResourceChange"][key] = val
            with self.subTest(key=key, val=val), self.assertRaises(Hold):
                u.verify_report(ACCOUNT, STACK, NAME, CHANGE, r)
        for override in ({"NextToken": "page2"}, {"StackId": "wrong"}, {"ParentChangeSetId": "other"},
                         {"ChangeSetType": "CREATE"}, {"ExecutionStatus": "EXECUTE_COMPLETE"},
                         {"Changes": report()["Changes"] * 2}, {"Capabilities": ["CAPABILITY_IAM"]}):
            with self.subTest(override=override), self.assertRaises(Hold):
                u.verify_report(ACCOUNT, STACK, NAME, CHANGE, report() | override)

    def test_empty_or_one_inventory_never_ignores_unknown_candidates(self):
        for rows in ([report(), report()], [report() | {"ChangeSetId": CHANGE + "x"}], []):
            with self.subTest(rows=rows), self.assertRaises(Hold):
                u.verify_inventory({"Summaries": rows}, STACK, NAME, CHANGE)
        with self.assertRaises(Hold):
            u.verify_inventory({"Summaries": [report()]}, STACK)
        with self.assertRaises(Hold):
            u.change_name("123", "2")

    def test_artifact_template_is_pinned(self):
        body = {"Resources": dict.fromkeys(u.plan.ADD, {})}
        with patch.object(u.plan, "NEXT", u.guard.digest(body)):
            u.verify_original({"TemplateBody": body, "StagesAvailable": ["Original"]})
            change = deepcopy(body)
            change["Resources"]["Other"] = {}
            with self.assertRaises(Hold):
                u.verify_original({"TemplateBody": change, "StagesAvailable": ["Original"]})


class Sequencing(unittest.TestCase):
    def invoke(self, *, approval="add-held-zip-only", drift=False, uncertain=False, observed=True):
        from unittest.mock import Mock
        prior = tuple(u.storage.RESOURCES)
        keys = {"StackName": STACK, "ChangeSetName": CHANGE}
        base = Mock(side_effect=[(STACK, prior), ("other" if drift else STACK, prior)])
        calls = []

        def read(service, op, **kw):
            calls.append(op)
            self.assertEqual(service, "cloudformation")
            if op == "list-change-sets":
                self.assertEqual(kw, {"StackName": STACK})
                return {"Summaries": [] if calls.count(op) == 1 else [report()]}
            if op == "describe-change-set":
                self.assertEqual(kw, keys)
                return report()
            self.assertEqual((op, kw), ("get-template", keys | {"TemplateStage": "Original"}))
            return {"TemplateBody": {}, "StagesAvailable": ["Original"]}

        def create(service, op, **kw):
            calls.append(op)
            self.assertEqual((service, op, kw["ChangeSetType"], kw["ImportExistingResources"]),
                             ("cloudformation", "create-change-set", "UPDATE", False))
            return {"StackId": STACK, "Id": CHANGE}

        def execute(service, op, **kw):
            calls.append(op)
            self.assertEqual((service, op), ("cloudformation", "execute-change-set"))
            self.assertEqual(kw, keys | {"ClientRequestToken": "held-zip-123456-1"})
            if uncertain:
                raise OSError()
            return {}

        def check(stack, old, token):
            self.assertEqual((stack, old, token), (STACK, prior, "held-zip-123456-1"))
            return observed

        with patch.object(u.plan, "NEXT", u.guard.digest({})):
            if drift or approval != "add-held-zip-only":
                with self.assertRaises(Hold):
                    u.update_once(account=ACCOUNT, run="123456", attempt="1", approved=approval, candidate_raw=b"{}",
                                  precheck=base, read=read, create=create, execute=execute, readback=check, sleep=Mock())
                return calls, None
            result = u.update_once(account=ACCOUNT, run="123456", attempt="1", approved=approval, candidate_raw=b"{}",
                                   precheck=base, read=read, create=create, execute=execute, readback=check, sleep=Mock())
        return calls, result

    def test_exact_one_create_and_write_and_readback(self):
        calls, result = self.invoke()
        self.assertEqual(calls, ["list-change-sets", "create-change-set", "describe-change-set", "get-template",
                                 "list-change-sets", "execute-change-set"])
        self.assertEqual(result, "HELD_ZIP_TWO_CREATED_INGRESS_OFF")

    def test_guard_stops_before_writes_or_execution(self):
        self.assertEqual(self.invoke(approval="hold")[0], [])
        self.assertNotIn("execute-change-set", self.invoke(drift=True)[0])

    def test_uncertain_write_does_not_retry(self):
        calls, result = self.invoke(uncertain=True, observed=False)
        self.assertEqual(calls.count("execute-change-set"), 1)
        self.assertEqual(result, "HOLD_ZIP_UPDATE_UNKNOWN_READBACK_REQUIRED_DO_NOT_RETRY")
