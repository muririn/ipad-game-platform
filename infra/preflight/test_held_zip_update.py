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
