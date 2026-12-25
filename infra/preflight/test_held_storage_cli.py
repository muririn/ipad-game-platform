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

    def test_official_api_allowlist_and_no_embedded_user_supplied_url(self):
        for url in (API + "/issues/621", API + "/actions/runs/1/attempts/2?foo=bar",
                    "https://example.net/", API + "/actions/runs/1/attempts/2/../../../"):
            with self.subTest(url=url), patch.object(cli.urllib.request, "build_opener") as make:
                with self.assertRaises(Hold):
                    cli.github(url, "workflow-token-not-real")
                make.assert_not_called()


if __name__ == "__main__":
    unittest.main()
