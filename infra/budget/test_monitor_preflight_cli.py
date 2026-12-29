import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from monitor_preflight_cli import public_hold, transport
from monitor_preflight_source import read_preflight
from monitor_preflight import STACK, TAG, MATCH
from reconcile_candidate import APPROVED, Hold

CLI = Path(__file__).with_name("monitor_preflight_cli.py")
ACCOUNT = "123456789012"
IDENTITY = dict(Account=ACCOUNT, Arn=f"arn:aws:sts::{ACCOUNT}:assumed-role/role/session", UserId="test-only")
TAG_REPLY = {"CostAllocationTags": [{"TagKey": TAG, "Status": "Active", "Type": "UserDefined"}]}
OUTPUT_CANARY = "public-test-output-marker"
BASE = {
    "get-caller-identity": [0, json.dumps(IDENTITY), ""],
    "get-caller-identity-last": [0, json.dumps(IDENTITY), ""],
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
operation = sys.argv[2]
history = (root / "calls").read_text() if (root / "calls").exists() else ""
if operation == "get-caller-identity" and '"get-caller-identity"' in history:
    operation = "get-caller-identity-last"
with (root / "calls").open("a") as log:
    log.write(json.dumps(sys.argv[1:]) + "\\n")
rc, out, err = json.loads((root / "responses.json").read_text())[operation]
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

    def test_runner_cli_2425_terminal_errors(self):
        def stack_error(code, message, suffix=" (reached max retries: 0)"):
            return [254, "", f"\naws: [ERROR]: An error occurred ({code}) when calling the DescribeStacks operation{suffix}: {message}\n"]

        absent = f"Stack with id {STACK} does not exist"
        cases = (
            (MATCH, stack_error("ValidationError", absent), 5),
            ("HOLD_PREFLIGHT_STACK_AUTHZ", stack_error("AccessDenied", OUTPUT_CANARY), 2),
            ("HOLD_PREFLIGHT_STACK_SERVICE_UNKNOWN", stack_error("Throttling", OUTPUT_CANARY), 2),
            ("HOLD_PREFLIGHT_STACK_SERVICE_UNKNOWN", stack_error("ValidationError", absent + "."), 2),
            ("HOLD_PREFLIGHT_STACK_UNPARSED", stack_error("ValidationError", absent, " (reached max retries: 1)"), 2),
            ("HOLD_PREFLIGHT_STACK_UNPARSED", stack_error("ValidationError", absent, f" ({OUTPUT_CANARY})"), 2),
            ("HOLD_PREFLIGHT_STACK_UNPARSED", stack_error("ValidationError", absent + "\n" + OUTPUT_CANARY), 2),
            ("HOLD_PREFLIGHT_STACK_UNPARSED", [254, OUTPUT_CANARY, stack_error("ValidationError", absent)[2]], 2),
        )
        for verdict, result, call_count in cases:
            with self.subTest(verdict=verdict):
                self.assertEqual(len(self.run_fake(verdict, {"describe-stacks": result})), call_count)

    def test_unsupported_legacy_format_fails_closed(self):
        self.run_fake("HOLD_PREFLIGHT_STS_FIRST_USAGE", {"get-caller-identity": [252, "", "Unknown options: --cli-error-format,legacy"]})

    def test_denied_versus_other_target(self):
        self.run_fake("HOLD_PREFLIGHT_BUDGET_AUTHZ", {"describe-budget": [254, "", f"An error occurred (AccessDeniedException) when calling the DescribeBudget operation: {OUTPUT_CANARY}"]})
        self.run_fake("HOLD_PREFLIGHT_STACK_SERVICE_UNKNOWN", {"describe-stacks": [254, "", "An error occurred (ValidationError) when calling the DescribeStacks operation: Stack with id other does not exist"]})

    def test_incomplete_and_invalid(self):
        self.run_fake("HOLD_PREFLIGHT_TAG_INCOMPLETE", {"list-cost-allocation-tags": [0, json.dumps(dict(TAG_REPLY, NextToken=OUTPUT_CANARY)), ""]})
        self.run_fake("HOLD_PREFLIGHT_TAG_UNPARSED", {"list-cost-allocation-tags": [0, OUTPUT_CANARY, ""]})
        self.run_fake("HOLD_PREFLIGHT_TAG_NOT_PROVEN_ACTIVE", {"list-cost-allocation-tags": [0, "{}", ""]})

    def test_reject_input_and_ambient_credentials_without_calls(self):
        self.assertEqual(self.run_fake("HOLD_PREFLIGHT_INPUT_USAGE", args=("--region", "us-west-2")), [])
        self.assertEqual(self.run_fake("HOLD_PREFLIGHT_INPUT_AUTH_ENV", env_override={"AWS_SESSION_TOKEN": ""}), [])

    def test_wrong_identity_fails_before_non_sts(self):
        calls = self.run_fake("HOLD_PREFLIGHT_STS_FIRST_IDENTITY", {"get-caller-identity": [0, json.dumps(dict(IDENTITY, Arn="wrong")), ""]})
        self.assertEqual([call[0] for call in calls], ["sts"])


    def test_unknown_service_at_each_phase_is_fixed_and_stops(self):
        stages = (
            ("get-caller-identity", "GetCallerIdentity", "STS_FIRST"),
            ("describe-stacks", "DescribeStacks", "STACK"),
            ("describe-budget", "DescribeBudget", "BUDGET"),
            ("list-cost-allocation-tags", "ListCostAllocationTags", "TAG"),
            ("get-caller-identity-last", "GetCallerIdentity", "STS_LAST"),
        )
        for index, (verb, operation, phase) in enumerate(stages):
            with self.subTest(phase=phase):
                error = f"An error occurred (Unexpected) when calling the {operation} operation: {OUTPUT_CANARY}"
                calls = self.run_fake(f"HOLD_PREFLIGHT_{phase}_SERVICE_UNKNOWN", {verb: [254, "", error]})
                self.assertEqual(len(calls), index + 1)

    def test_authorization_environment_and_unclassifiable_failures_are_distinct(self):
        for rc, error, reason in (
            (254, f"An error occurred (AuthorizationDenied) when calling the DescribeBudget operation: {OUTPUT_CANARY}", "AUTHZ"),
            (253, OUTPUT_CANARY, "AUTH_ENV"),
            (254, f"An error occurred (ExpiredToken) when calling the DescribeBudget operation: {OUTPUT_CANARY}", "AUTH_ENV"),
            (254, OUTPUT_CANARY, "UNPARSED"),
            (254, f"An error occurred (NotFoundException) when calling the DescribeStacks operation: {OUTPUT_CANARY}", "UNPARSED"),
        ):
            with self.subTest(reason=reason):
                self.run_fake(f"HOLD_PREFLIGHT_BUDGET_{reason}", {"describe-budget": [rc, "", error]})

    def test_semantic_holds_are_attributed_to_subject_not_last_transport_phase(self):
        self.run_fake("HOLD_PREFLIGHT_STACK_NOT_PROVEN_ABSENT",
                      {"describe-stacks": [0, json.dumps({"Stacks": [{"StackId": OUTPUT_CANARY}]}), ""]})
        self.run_fake("HOLD_PREFLIGHT_BUDGET_NOT_PROVEN_ABSENT",
                      {"describe-budget": [0, json.dumps({"Budget": {"BudgetName": OUTPUT_CANARY}}), ""]})
        self.run_fake("HOLD_PREFLIGHT_STS_LAST_IDENTITY_CHANGED",
                      {"get-caller-identity-last": [0, json.dumps(dict(IDENTITY, UserId=OUTPUT_CANARY)), ""]})

    def test_subprocess_timeout_and_unknown_diagnostic_are_suppressed(self):
        def timed_out(*args, **kwargs):
            raise subprocess.TimeoutExpired(OUTPUT_CANARY, 15, output=OUTPUT_CANARY, stderr=OUTPUT_CANARY)

        read, observed = transport("aws", {}, ACCOUNT, run=timed_out)
        with self.assertRaises(Hold) as fail:
            read_preflight(ACCOUNT, read)
        self.assertEqual(public_hold(observed, fail.exception), "HOLD_PREFLIGHT_STS_FIRST_TIMEOUT")
        self.assertEqual(public_hold(lambda: (OUTPUT_CANARY, OUTPUT_CANARY), fail.exception),
                         "HOLD_PREFLIGHT_INPUT_UNKNOWN")


if __name__ == "__main__":
    unittest.main()
