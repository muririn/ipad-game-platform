"""Local structural and timing checks. This is not an AWS policy readback."""
import copy
import unittest

from make import template
from one_zip_window import window_template

DIGEST = "8a" * 32
START = "2027-01-01T00:00:00Z"
END = "2027-01-01T00:15:00Z"


class OneZipWindow(unittest.TestCase):
    def test_only_latch_document_differs(self):
        base = template()
        candidate = window_template(DIGEST, START, END)
        original = base["Resources"]["ReleaseStop"]["Properties"]["PolicyDocument"]
        normalized = copy.deepcopy(candidate)
        normalized["Resources"]["ReleaseStop"]["Properties"]["PolicyDocument"] = original
        self.assertEqual(normalized, base)
        self.assertEqual(candidate["Parameters"]["ReleaseLatch"]["Default"], "stopped")
        self.assertEqual(template(), base)

    def test_exact_key_role_time_and_conditional_write(self):
        observed = window_template(DIGEST, START, END)["Resources"]["ReleaseStop"]["Properties"]["PolicyDocument"]["Statement"]
        self.assertEqual(len(observed), 7)
        self.assertTrue(all(x["Effect"] == "Deny" and x["Action"] == ["s3:PutObject"] for x in observed))
        obj = {"Fn::Sub": "arn:${AWS::Partition}:s3:::ipad-game-lambda-artifacts-${AWS::AccountId}-ap-northeast-1"
                f"/releases/runtime/sha256/{DIGEST}/lambda.zip"}
        self.assertEqual(observed[0], {"Effect": "Deny", "Action": ["s3:PutObject"], "NotResource": [obj]})
        self.assertTrue(all(x.get("Resource") == [obj] and "NotResource" not in x for x in observed[1:]))
        self.assertEqual([x["Condition"] for x in observed[1:]], [
            {"ArnNotEquals": {"aws:PrincipalArn": {"Fn::Sub":
                "arn:${AWS::Partition}:iam::${AWS::AccountId}:role/ipad-game/release/ipad-game-runtime-ingest"}}},
            {"DateLessThan": {"aws:CurrentTime": START}},
            {"DateGreaterThanEquals": {"aws:CurrentTime": END}},
            {"Null": {"aws:CurrentTime": "true"}},
            {"StringNotEquals": {"s3:if-none-match": "*"}},
            {"Null": {"s3:if-none-match": "true"}},
        ])

    def test_no_wildcards_and_no_indefinite_windows(self):
        for digest, start, end in (
            ("*", START, END), (DIGEST.upper(), START, END), (DIGEST[:-1], START, END),
            (DIGEST, END, START), (DIGEST, START, START),
            (DIGEST, START, "2027-01-01T00:15:01Z"),
            (DIGEST, "2027-02-30T00:00:00Z", END),
            (DIGEST, "2027-01-01T00:00:00+00:00", END),
        ):
            with self.subTest(digest=digest, start=start, end=end), self.assertRaises(ValueError):
                window_template(digest, start, end)


if __name__ == "__main__":
    unittest.main()
