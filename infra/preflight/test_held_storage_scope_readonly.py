import contextlib
import io
import json
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from account_preflight import Hold
import held_storage_scope_diagnostic as diagnostic
import held_storage_scope_readonly as live
from test_held_storage_binding import gh_fixture
from test_stopped_storage_preview import ACCOUNT, GUID, ROOT, STACK, fixture


def owner_env(tmp):
    return dict(GITHUB_REPOSITORY=live.cli.CANONICAL, GITHUB_REPOSITORY_ID=live.cli.REPOSITORY_ID,
                GITHUB_ACTOR_ID=live.cli.OWNER_ID, GITHUB_TRIGGERING_ACTOR="muririn",
                GITHUB_EVENT_NAME="workflow_dispatch", GITHUB_REF="refs/heads/main", GITHUB_SHA="a" * 40,
                GITHUB_WORKFLOW_REF=f"{live.cli.CANONICAL}/{live.WORKFLOW}@refs/heads/main",
                GITHUB_RUN_ATTEMPT="1", RUNNER_TEMP=tmp, EXPECTED_ACCOUNT=ACCOUNT,
                AUDIT_GITHUB_TOKEN="private-token", AWS_ACCESS_KEY_ID="private-key",
                AWS_SECRET_ACCESS_KEY="private-key-secret", AWS_SESSION_TOKEN="private-session",
                PATH="/usr/bin:/bin", AWS_ENDPOINT_URL="https://injected.invalid")


class Boundary(unittest.TestCase):
    def test_workflow_identity_permissions_and_scope_order(self):
        path = Path(__file__).resolve().parents[2] / live.WORKFLOW
        script = path.read_text()
        guards = ["github.repository_id == '1499292716'", "github.actor_id == '51231871'",
                  "github.triggering_actor == 'muririn'", "github.event_name == 'workflow_dispatch'",
                  "github.ref == 'refs/heads/main'", "github.run_attempt == '1'"]
        self.assertIn("on:\n  workflow_dispatch:\npermissions: {}", script)
        self.assertIn("group: held-storage-bootstrap", script)
        self.assertIn("contents: read\n      actions: read\n      id-token: write", script)
        self.assertIn(f"role-session-name: {live.SESSION}", script)
        for condition in guards:
            self.assertIn(condition, script)
        self.assertLess(script.index("Test isolated read-only"), script.index("configure-aws-credentials"))
        self.assertLess(script.index("Rebuild pinned original"), script.index("configure-aws-credentials"))
        self.assertEqual(script.count("configure-aws-credentials"), 1)
        self.assertNotRegex(script, r"cloudformation:(Execute|Create|Delete|Update)|\bpull_request\b")
        # Execute only the local jq/shell serialization step with a fake account.
        fragment = script.split("      - name: Restrict session policy", 1)[1].split("      - name:", 1)[0]
        shell = "\n".join(line[10:] for line in fragment.split("        run: |\n", 1)[1].splitlines())
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "unit-output"
            subprocess.run(["bash", "-c", shell], check=True, capture_output=True,
                           env={"PATH": "/usr/bin:/bin", "GITHUB_OUTPUT": str(out),
                                "SMOKE_ROLE_ARN": f"arn:aws:iam::{ACCOUNT}:role/synthetic"})
            bindings = dict(line.split("=", 1) for line in out.read_text().splitlines())
        self.assertEqual(bindings["role"], f"arn:aws:iam::{ACCOUNT}:role/ipad-game-github-developer")
        lookup, cfn, deny = json.loads(bindings["policy"])["Statement"]
        self.assertEqual(lookup, dict(Effect="Allow", Action="cloudtrail:LookupEvents", Resource="*",
                                      Condition={"StringEquals": {"aws:RequestedRegion": live.REGION}}))
        exact_cfn = set(("cloudformation:DescribeChangeSet", "cloudformation:GetTemplate",
                         "cloudformation:DescribeStacks", "cloudformation:ListStackResources",
                         "cloudformation:ListChangeSets"))
        self.assertEqual(cfn["Effect"], "Allow")
        self.assertEqual(set(cfn["Action"]), exact_cfn)
        self.assertEqual(cfn["Resource"], f"arn:aws:cloudformation:{live.REGION}:{ACCOUNT}:stack/{live.STACK}/*")
        self.assertEqual(deny, dict(Effect="Deny", NotAction=["sts:GetCallerIdentity", "cloudtrail:LookupEvents",
                                                             *cfn["Action"]], Resource="*"))

    def test_adapter_rejects_unknown_names_mutation_and_out_of_window_before_subprocess(self):
        c = diagnostic.CANDIDATES[0]
        good = f"{ROOT}changeSet/{diagnostic.candidate_name(c)}/{GUID}"
        args_seen = []

        def process(args):
            args_seen.append(args)
            return SimpleNamespace(stdout=b"{}", returncode=0)

        reader = live.make_reader(ACCOUNT, invoke=process)
        lookup = {"LookupAttributes": [{"AttributeKey": "EventName", "AttributeValue": "CreateChangeSet"}],
                  "StartTime": c.minimum, "EndTime": c.maximum, "MaxResults": 50}
        for service, operation, params in (
            ("cloudformation", "execute-change-set", dict(StackName=STACK, ChangeSetName=good)),
            ("cloudformation", "create-change-set", dict(StackName=STACK)),
            ("cloudformation", "delete-change-set", dict(StackName=STACK, ChangeSetName=good)),
            ("cloudformation", "describe-change-set", dict(ChangeSetName=good.replace(str(c.run), "42"))),
            ("cloudformation", "get-template", dict(StackName=STACK, ChangeSetName=good, TemplateStage="Processed")),
            ("cloudformation", "list-change-sets", dict(StackName=STACK.replace("ipad-game-app-storage", "other"))),
            ("cloudtrail", "lookup-events", lookup | {"EndTime": "2026-12-30T07:14:00Z"}),
            ("cloudtrail", "lookup-events", lookup | {"MaxResults": 51}),
        ):
            with self.subTest(operation=operation), self.assertRaises(Hold):
                reader(service, operation, **params)
        self.assertEqual(args_seen, [])
        self.assertEqual(reader("cloudtrail", "lookup-events", **lookup), {})
        self.assertIn("--no-paginate", args_seen[0])
        self.assertIn("ap-northeast-1", args_seen[0])
        old = diagnostic.legacy
        legacy_lookup = lookup | {"StartTime": old.START, "EndTime": old.END, "MaxResults": 25}
        self.assertEqual(reader("cloudtrail", "lookup-events", **legacy_lookup), {})
        with self.assertRaises(Hold):
            reader("cloudtrail", "lookup-events", **(legacy_lookup | {"MaxResults": 50}))
        self.assertEqual(reader("cloudformation", "describe-change-set", ChangeSetName=
                               f"{ROOT}changeSet/{diagnostic.storage.CHANGE}/{GUID}"), {})

    def test_mocked_entry_point_reports_read_failure_and_missing_audit_without_raw_details(self):
        _, raw, manifest, pin = fixture()
        with tempfile.TemporaryDirectory() as tmp, patch.object(diagnostic, "TEMPLATE_SHA", pin):
            root = Path(tmp) / "held-scope-original"
            root.mkdir()
            (root / "storage.template.json").write_bytes(raw)
            (root / "storage.manifest.json").write_bytes(manifest)
            env = owner_env(tmp)
            seen = []

            def fetch(url, token):
                self.assertEqual(token, "private-token")
                old = diagnostic.legacy
                if url == old.URL:
                    return gh_fixture() | dict(id=old.RUN, run_attempt=old.ATTEMPT, head_sha=old.SOURCE_SHA,
                                                workflow_id=old.WORKFLOW, path=old.SOURCE_PATH)
                candidate = next(c for c in diagnostic.CANDIDATES if url.endswith(f"/{c.run}/attempts/{c.attempt}"))
                return gh_fixture() | dict(id=candidate.run, run_attempt=candidate.attempt, head_sha=candidate.head,
                                           run_started_at=candidate.minimum, updated_at=candidate.maximum)

            def process(args, **kw):
                self.assertEqual(kw["env"]["AWS_MAX_ATTEMPTS"], "1")
                self.assertNotIn("AWS_ENDPOINT_URL", kw["env"])
                self.assertEqual(kw["stderr"], subprocess.DEVNULL)
                if args[-2:] == ["sts", "get-caller-identity"]:
                    doc = dict(Account=ACCOUNT, Arn=f"arn:aws:sts::{ACCOUNT}:assumed-role/"
                                                   f"ipad-game-github-developer/{live.SESSION}")
                    return SimpleNamespace(returncode=0, stdout=json.dumps(doc).encode())
                params = json.loads(args[-1])
                if params["StartTime"] == diagnostic.CANDIDATES[1].minimum:
                    raise RuntimeError("arn:aws:iam::secret and private-key")
                return SimpleNamespace(returncode=0, stdout=b'{"Events":[]}')
            scored = live.main(env, process=process, fetch=fetch, emit=seen.append)
            self.assertEqual(scored, 0)
            self.assertEqual(seen, ["FRESH AUDIT_NOT_VISIBLE", "WITHHELD AWS_READ_FAILED",
                                    "OLDER AUDIT_NOT_VISIBLE", "LEGACY LEGACY_EVIDENCE_UNCONFIRMED", "INVENTORY STACK_UNPROVEN"])
            # Foreign workflow or rerun never reads the bundle or credentials.
            for override in ({"GITHUB_RUN_ATTEMPT": "2"}, {"GITHUB_WORKFLOW_REF": "other"},
                             {"GITHUB_TRIGGERING_ACTOR": "stranger"}, {"GITHUB_EVENT_NAME": "pull_request"}):
                with self.subTest(override=override):
                    result = io.StringIO()
                    with contextlib.redirect_stdout(result):
                        self.assertEqual(live.main(env | override, process=None, fetch=None, emit=print), 2)
                    self.assertEqual(result.getvalue(), "INPUT HOLD_READONLY_CONTEXT_UNCONFIRMED\n")


if __name__ == "__main__":
    unittest.main()
