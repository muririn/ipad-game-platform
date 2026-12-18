import json
from hashlib import sha256
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from reconcile_candidate import Hold, MATCH, canonical_candidate, parse, reconcile

RAW = Path(__file__).with_name("baseline.json").read_bytes()


class CandidateTests(unittest.TestCase):
    def test_exact_offline_match(self):
        receipt = canonical_candidate(RAW)
        self.assertEqual(receipt["limitCents"], 1600)
        self.assertEqual(receipt["budgetName"], "ipad-game-monthly-cost-guard")
        self.assertEqual(receipt["tagFilter"], "user:IpadGameBudgetScope$production")
        self.assertEqual(reconcile(RAW, receipt), MATCH)

    def test_matching_forged_pair_cannot_change_limit_scope_or_freeze(self):
        variants = [
            (("Resources","MonthlyBudget","Properties","Budget","BudgetLimit","Amount"), 17),
            (("Resources","MonthlyBudget","Properties","Budget","BudgetLimit","Unit"), "JPY"),
            (("Resources","MonthlyBudget","Properties","Budget","CostFilters"), {"TagKeyValue":["user:Project$ipad-game"]}),
            (("Resources","MonthlyBudget","Properties","Budget","BudgetName"), "ipad-game-monthly"),
            (("Resources","FreezeRelease","Properties","ActionThreshold","Value"), 99),
            (("Parameters","FreezeEnabled","Default"), "true"),
            (("Resources","FreezeRuntime","Condition"), "ScopeReady"),
        ]
        for path, value in variants:
            with self.subTest(path=path):
                doc = json.loads(RAW)
                ref = doc
                for component in path[:-1]:
                    ref = ref[component]
                ref[path[-1]] = value
                raw = json.dumps(doc).encode()
                receipt = canonical_candidate(RAW) | {"templateSha256": sha256(raw).hexdigest()}
                with self.assertRaises(Hold):
                    reconcile(raw, receipt)

    def test_old_live_contract_names_and_receipt_claims_rejected(self):
        for override in ({"budgetName":"ipad-game-monthly"}, {"tagFilter":"user:Project$ipad-game"},
                         {"includeTax":0}, {"limitCents":"1600"}, {"applied":True}, {"tagStatus":"Active"}):
            with self.subTest(override=override), self.assertRaises(Hold):
                reconcile(RAW, canonical_candidate(RAW) | override)

    def test_wrong_digest_or_missing_field_held(self):
        exact = canonical_candidate(RAW)
        with self.assertRaisesRegex(Hold, "templateSha256"):
            reconcile(RAW+b"\n",exact)
        del exact["region"]
        with self.assertRaises(Hold):
            reconcile(RAW,exact)

    def test_duplicate_fields_or_nonfinite_json_held(self):
        for malformed in (b'{"budgetName":"a","budgetName":"b"}',b'{"Amount":NaN}',b' '*300000):
            with self.assertRaises(Hold):
                parse(malformed)

    def test_cli_does_not_echo_malformed_input(self):
        with tempfile.TemporaryDirectory() as tmp:
            receipt=Path(tmp,"receipt.json")
            receipt.write_text('{"account-secret-sentinel":')
            out=subprocess.run([sys.executable, __file__.replace("test_reconcile_candidate","reconcile_candidate"),
                                str(Path(__file__).with_name("baseline.json")),str(receipt)],
                               capture_output=True,text=True,check=False)
            self.assertEqual(out.returncode,2)
            self.assertEqual(out.stdout,"")
            self.assertNotIn("account-secret-sentinel",out.stderr)
            self.assertEqual(out.stderr,"HOLD: malformed or unavailable input\n")


if __name__ == "__main__":
    unittest.main()
