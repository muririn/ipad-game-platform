import unittest
from evidence_pair import pair_receipts
from billing_coverage import assess

class Tests(unittest.TestCase):
    def setUp(self):
        self.now=1767408900
        self.common=dict(period_start="2026-01-01",period_end="2026-01-03",billing_view="fixture-view",
                       unit="USD",metric="UnblendedCost",charge_basis="usage-only-netting-disabled",
                       scope="all-regions-plus-global",service="CLOUDFRONT",observed_at=self.now-10,
                       complete=True,estimated=False,amount="0.000000001")
        self.a=dict(self.common,tag_filter=None)
        self.p=dict(self.common,tag_filter="IpadGameBudgetScope=production",tag_active=True,amount="0")
    def check(self, a=None, p=None):
        return pair_receipts(self.a if a is None else a,self.p if p is None else p,now=self.now,max_skew_s=300)
    def test_comparable_independent_receipts(self):
        reason,row=self.check()
        self.assertIsNone(reason)
        self.assertNotIn("billing_view",row)
        result=assess(now=self.now,period=row["period"],max_age_s=300,rows=[row])
        self.assertEqual(result["CLOUDFRONT"],"UNATTRIBUTED_ACCOUNT_RESIDUAL")
    def test_unmatched_receipts_fail_closed(self):
        for key,value in (("period_start","2025-12-31"),("unit","JPY"),("metric","BlendedCost"),
                          ("charge_basis","after-credits"),("billing_view","other"),("scope","tokyo-only"),
                          ("tag_filter",None)):
            with self.subTest(key=key):
                self.assertEqual(self.check(p=self.p|{key:value}),("UNKNOWN_SCOPE",None))
    def test_estimate_and_skew_and_missing(self):
        self.assertEqual(self.check(p=self.p|{"estimated":True}),("UNKNOWN_LAG",None))
        self.assertEqual(self.check(p=self.p|{"observed_at":self.now-311}),("UNKNOWN_STALE",None))
        p=dict(self.p);p.pop("amount")
        self.assertEqual(self.check(p=p),("UNKNOWN_MISSING",None))
    def test_same_invalid_or_future_period(self):
        for date, reason in (("20260103","UNKNOWN_PERIOD"),("2026-01-04","UNKNOWN_STALE")):
            self.assertEqual(self.check(self.a|{"period_end":date},self.p|{"period_end":date}),(reason,None))
