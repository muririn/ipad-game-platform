import unittest
from billing_coverage import assess, EXPECTED
MAX_AGE_S=48*3600

class Tests(unittest.TestCase):
    def setUp(self):
        self.t=1_000_000
        self.row=dict(service="CLOUDFRONT", scope="all-regions-plus-global",period="fixture",
                      observed_at=self.t,report_complete=True,estimated=False,tag_active=True,
                      unit="USD",metric="UnblendedCost",account_service_usd="0",tagged_service_usd="0")
    def get(self, rows):
        return assess(now=self.t,period="fixture",max_age_s=MAX_AGE_S,rows=rows)
    def test_absence_is_not_zero(self):
        r=self.get([self.row])
        self.assertEqual(r["CLOUDFRONT"],"OBSERVED_NO_RESIDUAL")
        self.assertEqual(r["CLOUDWATCH_LOGS"],"UNKNOWN_MISSING")
        self.assertEqual(set(r),set(EXPECTED))
    def test_regional_and_lagged_zero_unknown(self):
        for delta, reason in ((dict(scope="tokyo-only"),"UNKNOWN_SCOPE"),(dict(estimated=True),"UNKNOWN_LAG"),
                              (dict(report_complete=False),"UNKNOWN_LAG"),(dict(tag_active=False),"UNKNOWN_TAG"),
                              (dict(observed_at=self.t-MAX_AGE_S-1),"UNKNOWN_STALE"),
                              (dict(observed_at=self.t+1),"UNKNOWN_STALE")):
            with self.subTest(delta=delta):
                self.assertEqual(self.get([self.row|delta])["CLOUDFRONT"],reason)
    def test_difference_is_not_project_cost(self):
        r=self.get([self.row|dict(account_service_usd="0.000000001",tagged_service_usd="0")])
        self.assertEqual(r["CLOUDFRONT"],"UNATTRIBUTED_ACCOUNT_RESIDUAL")
    def test_conflicting_data_holds(self):
        self.assertEqual(self.get([self.row,self.row])["CLOUDFRONT"],"UNKNOWN_DUPLICATE")
        self.assertEqual(self.get([self.row|dict(tagged_service_usd="1")])["CLOUDFRONT"],"UNKNOWN_SCOPE")
        self.assertEqual(self.get([self.row|dict(tagged_service_usd=True)])["CLOUDFRONT"],"UNKNOWN_AMOUNT")
