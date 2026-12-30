import subprocess
import unittest

from account_preflight import Hold
from held_storage_once import apply_once, SESSION
from test_held_storage_readback import fixture as live_fixture
from test_stopped_storage_preview import ACCOUNT, GUID, ROOT, STACK, fixture, fake
import stopped_storage_preview as p


class OneWrite(unittest.TestCase):
    def exercise(self, fault=None):
        body, raw, manifest, pin = fixture()
        cold, live, writes = fake(body), live_fixture(), []
        name = f"{p.CHANGE}-42-2"
        change = ROOT + f"changeSet/{name}/{GUID}"
        cold["get-caller-identity"]["Arn"] = f"arn:aws:sts::{ACCOUNT}:assumed-role/ipad-game-github-developer/{SESSION}"
        cold["describe-change-set"].update(ChangeSetName=name, ChangeSetId=change, OnStackFailure="DO_NOTHING")
        cold["list-change-sets"] = {"Summaries": [dict(StackId=STACK, StackName=p.STACK,
            ChangeSetId=change, Status="CREATE_COMPLETE", ExecutionStatus="AVAILABLE")]}
        if fault == "other-preview":
            cold["list-change-sets"]["Summaries"].append(dict(cold["list-change-sets"]["Summaries"][0],
                                                             ChangeSetId="unrelated-preview"))
        elif fault == "unsafe-failure":
            cold["describe-change-set"]["OnStackFailure"] = "ROLLBACK"
        elif fault == "existing":
            cold["describe-table"] = {}
        def read(_, op, **kw):
            return (live if writes else cold)[op]
        def evidence():
            if fault == "old-arn":
                return STACK, change.replace("-42-2/", "-42-1/")
            return STACK, change
        def execute(service, op, **kw):
            writes.append((service, op, kw))
            live["describe-stack-events"] = {"StackEvents": [{
                "StackId": STACK, "PhysicalResourceId": STACK, "ResourceType": "AWS::CloudFormation::Stack",
                "LogicalResourceId": p.STACK, "ResourceStatus": "CREATE_COMPLETE",
                "ClientRequestToken": "other" if fault == "other-event" else kw["ClientRequestToken"],
            }]}
            if fault in {"timeout", "timeout-not-deployed"}:
                if fault == "timeout-not-deployed":
                    live["describe-stacks"]["Stacks"][0]["StackStatus"] = "REVIEW_IN_PROGRESS"
                raise subprocess.TimeoutExpired("unused", 1)
            return {}
        def recheck():
            if fault == "late-inventory-drift":
                raise Hold("CLI_INVENTORY_CHANGED")

        try:
            result = apply_once(raw=raw, manifest=manifest, pin=pin, account=ACCOUNT, run_attempt="42-2",
                                bind_fresh=evidence, read=read, execute=execute, before_execute=recheck)
        except Hold as e:
            result = str(e)
        return result, writes, change

    def test_exact_write_and_proof(self):
        outcome, writes, change = self.exercise()
        self.assertEqual(outcome, "HELD_STORAGE_CREATED_FIVE_VERIFIED_INGRESS_OFF")
        (service, op, req), = writes
        self.assertEqual((service, op), ("cloudformation", "execute-change-set"))
        self.assertEqual((req["StackName"], req["ChangeSetName"]), (STACK, change))
        self.assertEqual(set(req), {"StackName", "ChangeSetName", "ClientRequestToken"})

    def test_uncertain_response_reconciles_once_and_never_redispatches(self):
        for fault, outcome in (
            ("timeout", "HELD_STORAGE_CREATED_FIVE_VERIFIED_INGRESS_OFF"),
            ("timeout-not-deployed", "HOLD_APPLY_UNKNOWN_READBACK_REQUIRED_DO_NOT_RETRY"),
            ("other-event", "HOLD_APPLY_ACCEPTED_READBACK_PENDING_DO_NOT_RETRY"),
        ):
            with self.subTest(fault=fault):
                result, writes, _ = self.exercise(fault)
                self.assertEqual(result, outcome)
                self.assertEqual(len(writes), 1)

    def test_bad_candidate_and_existing_table_never_execute(self):
        for fault, outcome in (("old-arn", "APPLY_PROVENANCE_TARGET"), ("existing", "TABLE_EXISTS"),
                               ("unsafe-failure", "APPLY_FAILURE_MODE"), ("other-preview", "APPLY_OTHER_PREVIEWS"),
                               ("late-inventory-drift", "CLI_INVENTORY_CHANGED")):
            with self.subTest(fault=fault):
                result, writes, _ = self.exercise(fault)
                self.assertEqual(result, outcome)
                self.assertEqual(writes, [])


if __name__ == "__main__":
    unittest.main()
