from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from account_preflight import Hold
from held_storage_binding import API
import held_storage_cli as cli


class Cli(unittest.TestCase):
    def test_ci_and_non_owner_never_reach_aws(self):
        env = dict(GITHUB_REPOSITORY=cli.CANONICAL, GITHUB_REPOSITORY_ID=cli.REPOSITORY_ID,
                   GITHUB_ACTOR_ID=cli.OWNER_ID, GITHUB_TRIGGERING_ACTOR="muririn",
                   GITHUB_EVENT_NAME="workflow_dispatch", GITHUB_REF="refs/heads/main", GITHUB_SHA="a" * 40)
        cli.require_owner(env)
        for key, value in (("GITHUB_EVENT_NAME", "pull_request"), ("GITHUB_TRIGGERING_ACTOR", "else"),
                           ("GITHUB_ACTOR_ID", "1"), ("GITHUB_REF", "refs/heads/feature/621")):
            with self.subTest(key=key), patch.object(cli.storage, "preview") as preview, self.assertRaises(Hold):
                try:
                    cli.run("preview", Path("/tmp"), env | {key: value})
                finally:
                    preview.assert_not_called()

    def test_cli_write_needs_exact_opt_in_no_retries(self):
        response = SimpleNamespace(returncode=0, stdout="", stderr="")
        with patch.object(cli.subprocess, "run", return_value=response) as invoke:
            with self.assertRaises(Hold):
                cli.aws("cloudformation", "execute-change-set")
            with self.assertRaises(Hold):
                cli.aws("cloudformation", "delete-stack", allow_write=True)
            invoke.assert_not_called()
            self.assertEqual(cli.aws("cloudformation", "execute-change-set", allow_write=True,
                                     StackName="fixture", ChangeSetName="fixture", ClientRequestToken="fixture"), {})
            self.assertEqual(invoke.call_args.kwargs["env"]["AWS_MAX_ATTEMPTS"], "1")
            self.assertEqual(invoke.call_count, 1)

    def test_two_pinned_historical_candidates_do_not_block_a_fresh_preview(self):
        from test_audit_held_storage import audit_rows, event, gh
        from test_historical_held_storage_audit import HistoricalAudit
        from test_stopped_storage_preview import ACCOUNT, CHANGE, GUID, ROOT, STACK, fake, fixture
        import historical_held_storage_audit as newer

        doc, env, new_read, _ = HistoricalAudit().fixture(1, None)
        env["STORAGE_GITHUB_TOKEN"] = env["AUDIT_GITHUB_TOKEN"]
        body, *_ = fixture()
        fresh_name = cli.storage.CHANGE + "-51999999999-1"
        new_name = f"{cli.storage.CHANGE}-{newer.RUN}-{newer.ATTEMPT}"
        known = ROOT + f"changeSet/{new_name}/{GUID}"
        fresh = ROOT + f"changeSet/{fresh_name}/{GUID}"
        old_reports = fake(body)
        names = {CHANGE: cli.storage.CHANGE, known: new_name, fresh: fresh_name}

        def read(service, op, **kwargs):
            if op == "list-change-sets":
                return {"Summaries": [dict(ChangeSetId=ident, ChangeSetName=name,
                    StackId=STACK, StackName=cli.storage.STACK, Status="CREATE_COMPLETE",
                    ExecutionStatus="AVAILABLE") for ident, name in names.items()]}
            if op == "lookup-events":
                return (audit_rows(event()) if kwargs["StartTime"] == cli.prior.START
                        else new_read(service, op, **kwargs))
            if op == "describe-change-set" and kwargs["ChangeSetName"] == known:
                return new_read(service, op, **kwargs)
            self.assertIn(op, ("describe-change-set", "get-template", "describe-stacks", "list-stack-resources"))
            return old_reports[op]

        def get(url):
            self.assertIn(url, (cli.prior.URL, newer.URL))
            return gh() if url == cli.prior.URL else doc

        old = cli.prior_preview(read, get, ACCOUNT, STACK, body, env)
        cli.binding.verify_inventory(read, STACK, fresh, old)
        self.assertEqual(set(old), {CHANGE, known})

        # Candidate list changed since the audit: absence is not proof of safety.
        names.pop(known)
        with self.assertRaisesRegex(Hold, "APPLY_OTHER_PREVIEWS"):
            cli.binding.verify_inventory(read, STACK, fresh, old)
        names[known] = new_name
        names["unknown"] = "unrelated"
        with self.assertRaisesRegex(Hold, "APPLY_OTHER_PREVIEWS"):
            cli.binding.verify_inventory(read, STACK, fresh, old)

        # A familiar name does not authorize an unrelated candidate ID.
        names.pop(known)
        names["unknown"] = new_name
        with self.assertRaisesRegex(Hold, "CLI_HISTORICAL_TARGET"):
            cli.prior_preview(read, get, ACCOUNT, STACK, body, env)

    def test_official_api_allowlist_and_no_embedded_user_supplied_url(self):
        for url in (API + "/issues/621", API + "/actions/runs/1/attempts/2?foo=bar",
                    "https://example.net/", API + "/actions/runs/1/attempts/2/../../../"):
            with self.subTest(url=url), patch.object(cli.urllib.request, "build_opener") as make:
                with self.assertRaises(Hold):
                    cli.github(url, "workflow-token-not-real")
                make.assert_not_called()


if __name__ == "__main__":
    unittest.main()
