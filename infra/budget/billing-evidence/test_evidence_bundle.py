import unittest
import test_evidence_pair
from evidence_bundle import assess_bundle, EXPECTED

class BundleTests(unittest.TestCase):
    def setUp(self):
        fixture=test_evidence_pair.Tests()
        fixture.setUp()
        self.now=fixture.now
        self.a=dict(fixture.a,source_status="observed",rows=[dict(service=s,amount="0") for s in EXPECTED])
        self.p=dict(fixture.p,source_status="observed",rows=[dict(service=s,amount="0") for s in EXPECTED])

    def check(self, a=None, p=None):
        return assess_bundle(a or self.a,p or self.p,now=self.now,period="2026-01-01/2026-01-03",
                             max_age_s=300,max_skew_s=90)

    def test_all_seven_explicit_zero(self):
        self.assertEqual(self.check(),dict.fromkeys(EXPECTED,"OBSERVED_NO_RESIDUAL"))

    def test_missing_duplicate_and_residual_are_independent(self):
        a=[row for row in self.a["rows"] if row["service"]!="CLOUDFRONT"]
        a.append(dict(service="DYNAMODB",amount="0"))
        a=[dict(row,amount="0.000000001") if row["service"]=="LAMBDA" else row for row in a]
        result=self.check(a=dict(self.a,rows=a))
        self.assertEqual(result["CLOUDFRONT"],"UNKNOWN_MISSING")
        self.assertEqual(result["DYNAMODB"],"UNKNOWN_DUPLICATE")
        self.assertEqual(result["LAMBDA"],"UNATTRIBUTED_ACCOUNT_RESIDUAL")
        self.assertEqual(result["S3"],"OBSERVED_NO_RESIDUAL")

    def test_cross_view_or_source_denied_is_not_a_zero(self):
        for changed,expected in ((dict(billing_view="other"),"UNKNOWN_SCOPE"),
                                  (dict(source_status="denied"),"UNKNOWN_SOURCE"),
                                  (dict(estimated=True),"UNKNOWN_LAG")):
            self.assertEqual(self.check(p=self.p|changed),dict.fromkeys(EXPECTED,expected))

    def test_negative_and_missing_amounts(self):
        rows=self.p["rows"][:]
        rows[0]=dict(service=EXPECTED[0],amount="-0.01")
        rows[1]=dict(service=EXPECTED[1])
        result=self.check(p=dict(self.p,rows=rows))
        self.assertEqual(result[EXPECTED[0]],"UNKNOWN_AMOUNT")
        self.assertEqual(result[EXPECTED[1]],"UNKNOWN_MISSING")
