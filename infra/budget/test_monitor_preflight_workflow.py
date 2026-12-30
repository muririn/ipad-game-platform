"""Dependency-free assertions for the workflow's fixed authorization envelope."""
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import unittest

from monitor_preflight import STACK
from reconcile_candidate import APPROVED

ROOT = Path(__file__).resolve().parents[2]
WF = ROOT / ".github/workflows/aws-budget-preflight-readonly.yml"
ACCOUNT = "$" + "{{ steps.role.outputs.account }}"


def contract(text):
    # This deliberately accepts the fixed workflow form, not general YAML.
    assert text.split("    steps:\n", 1)[0] == """name: AWS Tokyo budget preflight (read only)
on:
  workflow_dispatch:
permissions: {}
jobs:
  preflight:
    if: >-
      false && (
      github.repository_id == '1499292716' &&
      github.actor_id == '51231871' &&
      github.actor == 'muririn' &&
      github.triggering_actor == 'muririn' &&
      github.ref == 'refs/heads/main' &&
      github.event_name == 'workflow_dispatch' &&
      github.run_attempt == '1'
      )
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    permissions:
      contents: read
      id-token: none
"""
    checkout, probe, resolve, oidc, verdict = re.split(r"(?m)^      - ", text)[1:]
    assert checkout.startswith("uses: actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803")
    assert checkout.endswith("        with:\n          persist-credentials: false\n")
    assert "--generate-cli-skeleton input" in probe and "--cli-error-format legacy" in probe
    assert "env -i" in probe and ">/dev/null 2>&1" in probe
    assert re.findall(r"\$\{\{ secrets\.([^ ]+) \}\}", text) == ["AWS_OIDC_SMOKE_ROLE_ARN"]
    assert re.findall(r"(?m)^ +echo (.*)$", resolve) == ["'HOLD_PREFLIGHT_ACCOUNT' >&2"]
    assert re.findall(r"(?m)^ +printf (.*)$", resolve) == [
        r"""'::add-mask::%s\n::add-mask::%s\n' "$account" "$arn" """.rstrip(),
        r"""'arn=%s\naccount=%s\n' "$arn" "$account" >> "$GITHUB_OUTPUT" """.rstrip(),
    ]
    assert "role/ipad-game-github-developer" in resolve
    assert re.findall(r"(?m)^ +uses: (\S+)", text) == [
        "aws-actions/configure-aws-credentials@dc15517bef6b1d2dbba9c6871a971c61ecfbc08e"]
    fields, sep, policy = oidc.partition("          inline-session-policy: >-\n")
    assert sep and dict(re.findall(r"(?m)^          ([a-z-]+): (.+)$", fields)) == {
        "role-to-assume": "$" + "{{ steps.role.outputs.arn }}",
        "allowed-account-ids": ACCOUNT, "aws-region": "ap-northeast-1", "audience": "sts.amazonaws.com",
        "role-duration-seconds": "900", "role-session-name": "ipad-game-budget-preflight",
        "disable-retry": "true", "unset-current-credentials": "true", "mask-aws-account-id": "true",
    }
    assert json.loads(policy) == {"Version": "2012-10-17", "Statement": [
        {"Effect": "Allow", "Action": ["ce:ListCostAllocationTags"], "Resource": "*",
         "Condition": {"StringEquals": {"aws:RequestedRegion": "us-east-1"}}},
        {"Effect": "Allow", "Action": ["cloudformation:DescribeStacks"],
         "Resource": f"arn:aws:cloudformation:ap-northeast-1:{ACCOUNT}:stack/{STACK}/*"},
        {"Effect": "Allow", "Action": ["budgets:ViewBudget"],
         "Resource": f"arn:aws:budgets::{ACCOUNT}:budget/{APPROVED['budgetName']}"},
    ]}
    assert verdict == (
        "name: Report only the fixed preflight verdict\n        shell: bash\n        env:\n"
        f"          BUDGET_PREFLIGHT_ACCOUNT: {ACCOUNT}\n"
        "        run: python3 -B infra/budget/monitor_preflight_cli.py\n"
    )
    for banned in ("PRODUCTION_BUDGET_ALERT_EMAIL", "upload-artifact", "GITHUB_STEP_SUMMARY",
                   "cat ", "set -x", "GetCostAndUsage", "ListStacks", "::debug::",
                   "continue-on-error", "working-directory", "pull_request", "environment:"):
        assert banned not in text


class WorkflowTest(unittest.TestCase):
    def test_exact_allowlist(self):
        contract(WF.read_text())

    def test_widened_or_disclosing_mutations_stop(self):
        text = WF.read_text()
        for old, new in (
            ("  workflow_dispatch:", "  workflow_dispatch:\n  pull_request:"),
            ("github.run_attempt == '1'", "github.run_attempt >= '1'"),
            ("github.actor_id == '51231871'", "github.actor_id == '123'"),
            ("refs/heads/main", "refs/heads/other"),
            ("    runs-on:", "    environment: production\n    runs-on:"),
            ("role-duration-seconds: 900", "role-duration-seconds: 3600"),
            ("stack/ipad-game-budget-guard/*", "stack/*/*"),
            ("cloudformation:DescribeStacks", "cloudformation:ListStacks"),
            ("ce:ListCostAllocationTags", "ce:GetCostAndUsage"),
            ("budgets:ViewBudget", "budgets:ModifyBudget"),
            ("python3 -B infra/budget/monitor_preflight_cli.py", "aws cloudformation describe-stacks"),
            ("HOLD_PREFLIGHT_ACCOUNT", 'HOLD_PREFLIGHT_ACCOUNT\\n          echo "$SMOKE_ROLE_ARN"'),
        ):
            with self.subTest(old=old):
                self.assertIn(old, text)
                with self.assertRaises((AssertionError, ValueError)):
                    contract(text.replace(old, new, 1))

    def test_bootstrap_branch_oidc(self):
        p = ROOT / "infra/bootstrap/developer/ipad-game-developer-bootstrap.json"
        tpl = json.loads(p.read_text())
        trust = tpl["Resources"]["DeveloperRole"]["Properties"]["AssumeRolePolicyDocument"]["Statement"]
        self.assertEqual(len(trust), 1)
        self.assertEqual(trust[0]["Condition"]["StringEquals"], {
            "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
            "token.actions.githubusercontent.com:sub": "repo:muririn@51231871/ipad-game-platform@1499292716:ref:refs/heads/main",
        })

    def test_actual_probe_shell_runs_only_fake_cli_skeleton_and_hides_output(self):
        section = WF.read_text().split("      - name: Verify offline tool compatibility", 1)[1]
        section = section.split("      - name: Resolve", 1)[0].split("        run: |\n", 1)[1]
        script = "\n".join(line[10:] for line in section.splitlines())
        want = ("sts get-caller-identity --generate-cli-skeleton input --region ap-northeast-1 "
                "--cli-error-format legacy --no-cli-auto-prompt --no-cli-pager")
        with tempfile.TemporaryDirectory() as td:
            aws = Path(td, "aws")
            for status, expected in ((0, ""), (252, "HOLD_PREFLIGHT_TOOLS\n")):
                aws.write_text(f'#!/bin/sh\ntest "$*" = "{want}" || exit 99\n'
                               f'echo public-fake-stdout\necho public-fake-stderr >&2\nexit {status}\n')
                aws.chmod(0o700)
                result = subprocess.run(["bash", "-c", script], capture_output=True, text=True,
                                        env={"PATH": td + os.pathsep + os.defpath}, timeout=5)
                self.assertEqual((result.returncode, result.stdout, result.stderr),
                                 (int(status != 0), expected, ""))


if __name__ == "__main__":
    unittest.main()
