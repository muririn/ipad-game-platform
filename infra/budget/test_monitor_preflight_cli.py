import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from monitor_preflight import STACK, TAG, MATCH
from reconcile_candidate import APPROVED

CLI = Path(__file__).with_name("monitor_preflight_cli.py")
ACCOUNT = "123456789012"
IDENTITY = dict(Account=ACCOUNT, Arn=f"arn:aws:sts::{ACCOUNT}:assumed-role/role/session", UserId="test-only")
TAG_REPLY = {"CostAllocationTags": [{"TagKey": TAG, "Status": "Active", "Type": "UserDefined"}]}
OUTPUT_CANARY = "public-test-output-marker"
BASE = {
    "get-caller-identity": [0, json.dumps(IDENTITY), ""],
    "describe-stacks": [254, "", f"aws: [ERROR]: An error occurred (ValidationError) when calling the DescribeStacks operation: Stack with id {STACK} does not exist"],
    "describe-budget": [254, "", f"An error occurred (NotFoundException) when calling the DescribeBudget operation: {OUTPUT_CANARY}"],
    "list-cost-allocation-tags": [0, json.dumps(TAG_REPLY), ""],
}


FAKE_AWS = """import json
import os
from pathlib import Path
import sys

assert {"AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN"} <= os.environ.keys()
assert not {"AWS_ENDPOINT_URL", "AWS_PROFILE", "AWS_ROLE_ARN"}.intersection(os.environ.keys())
root = Path(__file__).parent
with (root / "calls").open("a") as log:
    log.write(json.dumps(sys.argv[1:]) + "\\n")
rc, out, err = json.loads((root / "responses.json").read_text())[sys.argv[2]]
print(out, end="")
print(err, file=sys.stderr, end="")
raise SystemExit(rc)
"""


class MonitorPreflightCliTest(unittest.TestCase):
    def run_fake(self, expected, overrides=None, args=(), env_override=None):
        with tempfile.TemporaryDirectory() as directory:
            fake = Path(directory, "aws")
            calls = fake.with_name("calls")
            # The executable and public response fixtures never contain the
            # dummy values supplied to the subprocess environment.
            fake.write_text(f"#!{sys.executable}\n" + FAKE_AWS)
            fake.with_name("responses.json").write_text(json.dumps(dict(BASE, **(overrides or {}))))
            fake.chmod(0o700)
            env = {"PATH": directory, "AWS_ACCESS_KEY_ID": "ASIAFAKE",
                   "AWS_SECRET_ACCESS_KEY": "dummy-key-test-only", "AWS_SESSION_TOKEN": "dummy-token-test-only",
                   "BUDGET_PREFLIGHT_ACCOUNT": ACCOUNT, "AWS_PROFILE": "unexpected",
                   "AWS_ROLE_ARN": "unexpected", "AWS_ENDPOINT_URL": "unexpected"}
            env.update(env_override or {})
            result = subprocess.run([sys.executable, "-B", str(CLI), *args], env=env,
                                    capture_output=True, text=True, timeout=20)
            self.assertEqual(result.returncode, 0 if expected == MATCH else 1)
            self.assertNotIn(OUTPUT_CANARY, result.stdout + result.stderr)
            self.assertEqual(result.stdout, expected + "\n")
            self.assertEqual(result.stderr, "")
            return [json.loads(line) for line in calls.read_text().splitlines()] if calls.exists() else []

    def test_fixed_read_calls(self):
        calls = self.run_fake(MATCH)
        want = [
            ("sts", "get-caller-identity", "ap-northeast-1", []),
            ("cloudformation", "describe-stacks", "ap-northeast-1", ["--stack-name", STACK]),
            ("budgets", "describe-budget", "us-east-1", ["--account-id", ACCOUNT, "--budget-name", APPROVED["budgetName"]]),
            ("ce", "list-cost-allocation-tags", "us-east-1", ["--type", "UserDefined", "--tag-keys", TAG]),
            ("sts", "get-caller-identity", "ap-northeast-1", []),
        ]
        self.assertEqual(len(calls), len(want))
        for call, (service, operation, region, options) in zip(calls, want):
            self.assertEqual(call[:4], [service, operation, "--region", region])
            self.assertEqual(call[4:], ["--output", "json", "--cli-error-format", "legacy",
                                        "--no-cli-pager", "--no-cli-auto-prompt", "--no-paginate",
                                        "--cli-connect-timeout", "5", "--cli-read-timeout", "8", *options])

    def test_unsupported_legacy_format_fails_closed(self):
        self.run_fake("HOLD_CLI_FAILURE", {"get-caller-identity": [252, "", "Unknown options: --cli-error-format,legacy"]})

    def test_denied_versus_other_target(self):
        self.run_fake("HOLD_CLI_DENIED", {"describe-budget": [254, "", f"An error occurred (AccessDeniedException) when calling the DescribeBudget operation: {OUTPUT_CANARY}"]})
        self.run_fake("HOLD_CLI_FAILURE", {"describe-stacks": [254, "", "An error occurred (ValidationError) when calling the DescribeStacks operation: Stack with id other does not exist"]})

    def test_incomplete_and_invalid(self):
        self.run_fake("HOLD_CLI_INCOMPLETE", {"list-cost-allocation-tags": [0, json.dumps(dict(TAG_REPLY, NextToken=OUTPUT_CANARY)), ""]})
        self.run_fake("HOLD_CLI_RESPONSE", {"list-cost-allocation-tags": [0, OUTPUT_CANARY, ""]})
        self.run_fake("HOLD_TAG_NOT_PROVEN_ACTIVE", {"list-cost-allocation-tags": [0, "{}", ""]})

    def test_reject_input_and_ambient_credentials_without_calls(self):
        self.assertEqual(self.run_fake("HOLD_CLI_INPUT", args=("--region", "us-west-2")), [])
        self.assertEqual(self.run_fake("HOLD_CLI_SESSION", env_override={"AWS_SESSION_TOKEN": ""}), [])

    def test_wrong_identity_fails_before_non_sts(self):
        calls = self.run_fake("HOLD_CLI_SESSION", {"get-caller-identity": [0, json.dumps(dict(IDENTITY, Arn="wrong")), ""]})
        self.assertEqual([call[0] for call in calls], ["sts"])


if __name__ == "__main__":
    unittest.main()
