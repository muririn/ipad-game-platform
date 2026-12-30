import json
import stat
import unittest
from pathlib import Path

from monitor_change_set import MATCH
from monitor_preview_cli import PREFLIGHT_OK, ROLE, SESSION, preview
from test_monitor_change_set import ACCOUNT, PREFIX, UUID, fixture

RUN = "123"
DESTINATION = "test-fixture@example.invalid"
NAME = f"budget-monitor-{RUN}-1"
IDENTITY = {"Account": ACCOUNT, "Arn": f"arn:aws:sts::{ACCOUNT}:assumed-role/{ROLE}/{SESSION}"}
CS = f"{PREFIX}changeSet/{NAME}/{UUID}"
WORKFLOW = Path(__file__).resolve().parents[2] / ".github/workflows/aws-budget-notification-preview.yml"


class PreviewRunner(unittest.TestCase):
    def driver(self, **options):
        calls, receipts = [], []
        desc, get, stack = fixture()
        desc.update(ChangeSetId=CS, ChangeSetName=NAME)
        stack_id = desc["StackId"]

        def fake(verb, *args):
            calls.append(verb)
            if verb == "get-caller-identity":
                return options.get("identity", IDENTITY)
            if verb == "preflight":
                return options.get("preflight", PREFLIGHT_OK)
            if verb == "create-change-set":
                self.assertEqual(args[0], "--cli-input-json")
                self.assertNotIn(DESTINATION, " ".join(args))
                p = Path(args[1].removeprefix("file://"))
                self.assertEqual(stat.S_IMODE(p.stat().st_mode), 0o600)
                packet = json.loads(p.read_text())
                self.assertEqual(packet["ChangeSetType"], "CREATE")
                self.assertEqual(packet["ChangeSetName"], NAME)
                self.assertEqual(packet["ClientToken"], NAME)
                self.assertEqual(packet["Parameters"][0]["ParameterValue"], DESTINATION)
                self.assertNotIn("RoleARN", packet)
                receipts.append(p)
                if "create_error" in options:
                    raise ValueError(DESTINATION)
                return {"Id": options.get("change", CS), "StackId": stack_id}
            if verb == "describe-change-set":
                self.assertEqual(args, ("--change-set-name", CS))
                if "pending" in options:
                    return dict(desc, Status="CREATE_IN_PROGRESS")
                return desc
            if verb == "get-template":
                self.assertEqual(args, ("--change-set-name", CS, "--template-stage", "Original"))
                return get
            if verb == "describe-stacks":
                self.assertEqual(args, ("--stack-name", stack_id))
                return stack
            self.fail("unexpected AWS operation")

        return fake, calls, receipts

    def test_exact_preview_once_and_cleanup(self):
        fake, calls, receipts = self.driver()
        self.assertEqual(preview(ACCOUNT, DESTINATION, RUN, fake, lambda _: None), MATCH)
        self.assertEqual(calls, ["get-caller-identity", "preflight", "create-change-set", "describe-change-set",
                                 "get-template", "describe-stacks", "get-caller-identity"])
        self.assertFalse(receipts[0].exists())

    def test_failed_authority_and_incomplete_preflight_do_not_create(self):
        for options in ({"identity": {"Account": ACCOUNT}}, {"preflight": "HOLD"}):
            fake, calls, _ = self.driver(**options)
            with self.assertRaises(ValueError):
                preview(ACCOUNT, DESTINATION, RUN, fake, lambda _: None)
            self.assertNotIn("create-change-set", calls)

    def test_uncertain_create_is_not_retried_and_never_executed(self):
        for options in ({"create_error": True}, {"change": CS + "x"}, {"pending": True}):
            fake, calls, files = self.driver(**options)
            with self.assertRaises(ValueError):
                preview(ACCOUNT, DESTINATION, RUN, fake, lambda _: None)
            self.assertEqual(calls.count("create-change-set"), 1)
            self.assertNotIn("get-template", calls)
            self.assertFalse(files[0].exists())

    def test_workflow_uses_only_protected_main_manual_first_attempt(self):
        wf = WORKFLOW.read_text()
        for expected in ("workflow_dispatch:", "github.repository_id == '1499292716'",
                         "github.actor_id == '51231871'", "github.triggering_actor == 'muririn'",
                         "github.ref == 'refs/heads/main'", "github.run_attempt == '1'",
                         "environment: production", "secrets.PRODUCTION_BUDGET_ALERT_EMAIL",
                         "ipad-game/budget/ipad-game-budget-preview"):
            self.assertIn(expected, wf)
        for prohibited in ("pull_request:", "push:", "upload-artifact", "execute-change-set",
                           "AdministratorAccess", "GITHUB_STEP_SUMMARY"):
            self.assertNotIn(prohibited, wf)


if __name__ == "__main__":
    unittest.main()
