from copy import deepcopy
import unittest
from inventory_model import classify

PINS = {"run-a-id": "run-a-name", "run-b-id": "run-b-name"}

class Tests(unittest.TestCase):
    def setUp(self):
        self.a = {"Summaries": [
            dict(ChangeSetId=i, StackId="target", StackName="expected", ChangeSetName=n,
                 Status="CREATE_COMPLETE", ExecutionStatus="AVAILABLE")
            for i, n in PINS.items()]}
        self.b = deepcopy(self.a)
    def check(self, expected, pins=PINS):
        self.assertEqual(classify(self.a, self.b, "target", pins, stack_name="expected"), expected)
    def test_order(self):
        self.b["Summaries"].reverse()
        self.check("OBSERVED_TWO_PINNED_NO_APPLY")
    def test_same_name_new_id(self):
        for s in (self.a, self.b):
            s["Summaries"][1]["ChangeSetId"] = "not-bound"
        self.check("HOLD_UNKNOWN")
    def test_omitted(self):
        for s in (self.a,self.b):
            s["Summaries"].pop()
        self.check("HOLD_PIN_MISSING")
    def test_drift(self):
        self.b["Summaries"][0]["ExecutionStatus"] = "OBSOLETE"
        self.check("HOLD_DRIFT")
    def test_pagination(self):
        self.a["NextToken"] = "private"
        self.check("HOLD_INCOMPLETE")
    def test_duplicate(self):
        self.b["Summaries"].append(deepcopy(self.b["Summaries"][0]))
        self.check("HOLD_DUPLICATE")
    def test_scope(self):
        self.b["Summaries"][0]["StackId"] = "other"
        self.check("HOLD_SCOPE")
    def test_wrong_name(self):
        self.a["Summaries"][0]["StackName"] = "other"
        self.check("HOLD_SCOPE")
    def test_nested_or_nonboolean_flags(self):
        for key, value in (("RootChangeSetId", "other"), ("ParentChangeSetId", ""),
                           ("IncludeNestedStacks", True), ("IncludeNestedStacks", 0)):
            with self.subTest(key=key, value=value):
                self.a = deepcopy(self.b)
                self.a["Summaries"][0][key] = value
                self.check("HOLD_SCOPE")
    def test_invalid(self):
        self.a["Summaries"][0]["ChangeSetId"] = ""
        self.check("HOLD_INVALID")
    def test_wrong_state(self):
        for s in (self.a,self.b):
            s["Summaries"][0]["ExecutionStatus"] = "OBSOLETE"
        self.check("HOLD_STATE")
    def test_missing_proof(self):
        self.check("HOLD_PROVENANCE", {"run-a-id":"run-a-name"})
if __name__ == "__main__":
    unittest.main()
