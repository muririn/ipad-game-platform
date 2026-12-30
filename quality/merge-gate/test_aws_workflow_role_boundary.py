"""Fail CI if GitHub Actions can directly resume the old Admin role route."""
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[2] / ".github/workflows"
OLD = "ipad-game-github-developer"
OPAQUE_ROLE = "aws-oidc-smoke.yml"
BUDGET_PREVIEW = "aws-budget-notification-preview.yml"
BLOCKED = re.compile(r"^    if: (?:false && \([^\n]+\)\n|>-\n      false && \(\n(?: {6}[^\n]*\n)+      \)\n|\$\{\{ false \}\}\n)")


def jobs(source):
    body = source.split("\njobs:\n", 1)[1]
    return re.split(r"(?m)^  [a-zA-Z0-9_-]+:\n", body)[1:]


def blocked(body):
    return bool(BLOCKED.match(body)) and not re.search(r"(?m)^      id-token:\s*write\s*$", body)


class RoleBoundary(unittest.TestCase):
    def test_developer_paths_cannot_request_oidc(self):
        files = list(ROOT.glob("*.yml")) + list(ROOT.glob("*.yaml"))
        target_count = 0
        for f in files:
            text = f.read_text()
            if OLD not in text and f.name != OPAQUE_ROLE:
                continue
            target_count += 1
            with self.subTest(workflow=f.name):
                self.assertTrue(jobs(text))
                self.assertTrue(all(blocked(job) for job in jobs(text)))
        self.assertGreater(target_count, 20)

    def test_no_active_aws_assumption_without_fixed_dedicated_binding(self):
        for f in [*ROOT.glob("*.yml"), *ROOT.glob("*.yaml")]:
            text = f.read_text()
            if "aws-actions/configure-aws-credentials@" not in text:
                continue
            for job in jobs(text):
                if "aws-actions/configure-aws-credentials@" not in job or blocked(job):
                    continue
                with self.subTest(workflow=f.name):
                    self.assertEqual(f.name, BUDGET_PREVIEW)
                    self.assertIn("role/ipad-game/budget/ipad-game-budget-preview", job)
                    self.assertIn("role-to-assume: ${{ steps.role.outputs.arn }}", job)
                    self.assertNotIn("role-to-assume: ${{ secrets.", job)

    def test_offline_ci_and_dedicated_preview_remain_available(self):
        for f in ("verify.yml", "verify-budget.yml", BUDGET_PREVIEW):
            with self.subTest(workflow=f):
                self.assertTrue(any(not blocked(job) for job in jobs((ROOT / f).read_text())))

    def test_mutations_are_not_considered_blocked(self):
        self.assertFalse(blocked("    if: github.ref == 'refs/heads/main'\n      id-token: none\n"))
        self.assertFalse(blocked("    if: false && github.ref == 'refs/heads/main'\n      id-token: write\n"))


if __name__ == "__main__":
    unittest.main()
