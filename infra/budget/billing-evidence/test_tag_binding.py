import json
from pathlib import Path
import unittest

import test_evidence_pair
from evidence_pair import pair_receipts


class ProductionTagTests(unittest.TestCase):
    def test_committed_budget_filter_is_the_only_matching_project_scope(self):
        fixture = test_evidence_pair.Tests()
        fixture.setUp()
        template = json.loads(Path(__file__).resolve().parents[1].joinpath("baseline.json").read_text())
        filters = template["Resources"]["MonthlyBudget"]["Properties"]["Budget"]["CostFilters"]
        [budget_filter] = filters["TagKeyValue"]
        self.assertEqual(budget_filter, "user:IpadGameBudgetScope$production")
        expected = budget_filter.removeprefix("user:").replace("$", "=", 1)

        def compare(tag):
            return pair_receipts(fixture.a, dict(fixture.p, tag_filter=tag),
                                 now=fixture.now, max_skew_s=300)[0]

        self.assertIsNone(compare(expected))
        for tag in (None, "Project=ipad-game", "IpadGameBudgetScope=staging",
                    "IpadGameBudgetScope=production,staging"):
            with self.subTest(tag=tag):
                self.assertEqual(compare(tag), "UNKNOWN_SCOPE")
