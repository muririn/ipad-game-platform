import os
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from direct_operator_readback import HOLD, read_using_profile, verify_identity
from monitor_preview_role import ROLE_NAME

ACCOUNT = "123456789012"
ROLE = "ApprovedOperator"


class DirectReadback(unittest.TestCase):
    def test_assumed_role_verified_and_reads_fixed_targets(self):
        calls = []

        def aws(service, verb, *args, **kwargs):
            calls.append(verb)
            if service == "sts":
                return {"Account": ACCOUNT, "Arn": f"arn:aws:sts::{ACCOUNT}:assumed-role/{ROLE}/direct"}
            if service == "iam":
                self.assertEqual((verb, args), ("get-role", ("--role-name", ROLE_NAME)))
            self.assertTrue(kwargs["absent"])
            return None

        self.assertEqual(verify_identity(ACCOUNT, ROLE, aws), "BUDGET_PREVIEW_ROLE_DIAG_STACK_ABSENT_ROLE_ABSENT")
        self.assertEqual(calls, ["get-caller-identity", "get-role", "describe-stacks", "get-caller-identity"])

    def test_foreign_or_non_role_stops_before_other_reads(self):
        for arn in ("arn:aws:iam::123456789012:root",
                    "arn:aws:sts::999999999999:assumed-role/ApprovedOperator/session",
                    f"arn:aws:sts::{ACCOUNT}:assumed-role/AnotherRole/session"):
            def aws(service, *_):
                self.assertEqual(service, "sts")
                return {"Account": ACCOUNT, "Arn": arn}
            with self.subTest(arn=arn), self.assertRaisesRegex(ValueError, HOLD):
                verify_identity(ACCOUNT, ROLE, aws)

    def test_only_named_sso_or_login_profile_and_no_ambient_keys(self):
        for present in (set(), {"sso_session"}, {"login_session"}, {"sso_session", "login_session"}):
            calls = []

            def run(argv, **kwargs):
                calls.append(argv)
                self.assertEqual(argv[:3], ["/aws", "--profile", "operator"])
                self.assertNotIn("AWS_ACCESS_KEY_ID", kwargs["env"])
                self.assertEqual(kwargs["env"]["AWS_IGNORE_CONFIGURED_ENDPOINT_URLS"], "true")
                if argv[3:5] == ["configure", "get"]:
                    key = argv[5]
                    return subprocess.CompletedProcess(argv, int(key not in present),
                                                       b"private-session\n" if key in present else b"", b"")
                return subprocess.CompletedProcess(argv, 0, b"{}", b"")

            with self.subTest(present=present), patch.dict(os.environ, {"AWS_ACCESS_KEY_ID": "private"}):
                if len(present) == 1:
                    client = read_using_profile("/aws", "/home/operator", "operator", run)
                    self.assertEqual(client("sts", "get-caller-identity"), {})
                    self.assertEqual(len(calls), 3)
                else:
                    with self.assertRaisesRegex(ValueError, HOLD):
                        read_using_profile("/aws", "/home/operator", "operator", run)
                    self.assertEqual(len(calls), 2)

    def test_ci_exits_before_aws(self):
        source = Path(__file__).with_name("direct_operator_readback.py")
        with patch.dict(os.environ, {"GITHUB_ACTIONS": "true"}):
            p = subprocess.run([sys.executable, "-B", str(source), "operator", ACCOUNT, ROLE],
                               check=False, capture_output=True, text=True)
        self.assertEqual((p.returncode, p.stdout, p.stderr), (1, HOLD + "\n", ""))


if __name__ == "__main__":
    unittest.main()
