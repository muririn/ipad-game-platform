import json
import unittest
import test_evidence_bundle
from summary_receipt import summarize

class SummaryTests(unittest.TestCase):
    def setUp(self):
        f=test_evidence_bundle.BundleTests()
        f.setUp()
        self.a,self.p=f.a,f.p
        self.w=dict(now=f.now,period="2026-01-01/2026-01-03",max_age_s=300,max_skew_s=90)

    def test_equal_rows_do_not_attest_an_authority_or_release(self):
        result=summarize(self.a,self.p,**self.w)
        self.assertEqual(result["no_observed_residual_count"],7)
        self.assertEqual(result["authority"],"unverified-offline-input")
        self.assertEqual(set(result),{"schema","authority","unknown_count","account_residual_count",
                                      "no_observed_residual_count","service_codes"})

    def test_denied_preserves_redacted_unknown_and_keeps_total(self):
        result=summarize(self.a|{"source_status":"denied","billing_view":"secret-fixture"},self.p,**self.w)
        self.assertEqual(result["unknown_count"],7)
        self.assertEqual(result["no_observed_residual_count"],0)
        self.assertNotIn("secret-fixture",json.dumps(result))

    def test_amount_and_unexpected_input_fields_never_echo(self):
        rows=list(self.a["rows"])
        rows[0]=rows[0]|{"amount":"21.987643219","secret":"account-marker"}
        result=summarize(self.a|{"rows":rows},self.p,**self.w)
        self.assertEqual(result["account_residual_count"],1)
        self.assertEqual(result["no_observed_residual_count"],6)
        for secret in ("21.987643219","account-marker","fixture-view"):
            self.assertNotIn(secret,json.dumps(result))
