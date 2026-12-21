from copy import deepcopy
import unittest

from verify_production_source import REPO_ID, REQUIRED_STEPS, VERIFY_ID, VERIFY_PATH, verify
from verify_production_source import source_summary


class SourceCheckTests(unittest.TestCase):
    def setUp(self):
        self.sha = "a" * 40
        identity = {"id": REPO_ID}
        run = dict(id=151, run_attempt=2, repository=identity,
                   head_repository=identity, workflow_id=VERIFY_ID, path=VERIFY_PATH,
                   event="push", head_branch="main", head_sha=self.sha,
                   status="completed", conclusion="success")
        self.event = dict(action="completed", repository=identity, workflow_run=deepcopy(run))
        self.job = dict(name="Local checks", run_id=151, head_sha=self.sha,
                        run_attempt=2, status="completed", conclusion="success",
                        steps=[dict(name=n, status="completed", conclusion="success")
                               for n in REQUIRED_STEPS])
        self.data = {
            "": identity,
            "/actions/runs/151": run,
            "/git/ref/heads/main": {"ref": "refs/heads/main",
                                   "object": {"type": "commit", "sha": self.sha}},
            "/actions/runs/151/attempts/2/jobs?per_page=100":
                {"total_count": 1, "jobs": [self.job]},
        }

    def test_accepts_exact_run(self):
        self.assertEqual(verify(self.event, self.data.__getitem__), (self.sha, 151, 2))

    def test_rejects_unbound_main_identity_even_with_matching_sha(self):
        path = "/git/ref/heads/main"
        for mutation in (
            {"ref": "refs/heads/other", "object": {"type": "commit", "sha": self.sha}},
            {"ref": "refs/heads/main", "object": {"type": "tag", "sha": self.sha}},
            {"object": {"type": "commit", "sha": self.sha}},
            {"ref": "refs/heads/main", "object": {"sha": self.sha}},
        ):
            with self.subTest(mutation=mutation):
                self.data[path] = mutation
                with self.assertRaises(ValueError):
                    verify(self.event, self.data.__getitem__)

    def test_rejects_wrong_event(self):
        for mutation in ({"event": "pull_request"}, {"workflow_id": 42},
                         {"head_repository": {"id": 72}}, {"head_branch": "other"}):
            with self.subTest(mutation=mutation):
                original = deepcopy(self.event)
                self.event["workflow_run"].update(mutation)
                with self.assertRaises(ValueError):
                    verify(self.event, self.data.__getitem__)
                self.event = original

    def test_rejects_stale_main_or_ci_attempt_on_final_read(self):
        for target in ("/git/ref/heads/main", "/actions/runs/151"):
            with self.subTest(target=target):
                match = []
                def get(path):
                    if path == target:
                        match.append(path)
                        if len(match) == 2:
                            return {"ref": "refs/heads/main", "object": {"type": "commit",
                                                                        "sha": "b" * 40}} if "ref" in path else {
                                **self.data[path], "run_attempt": 3}
                    return self.data[path]
                with self.assertRaises(ValueError):
                    verify(self.event, get)

    def test_rejects_non_success_job(self):
        self.job["conclusion"] = "skipped"
        with self.assertRaises(ValueError):
            verify(self.event, self.data.__getitem__)

    def test_rejects_duplicate_or_uninspected_jobs(self):
        key = "/actions/runs/151/attempts/2/jobs?per_page=100"
        for result in ({"total_count": 2, "jobs": [self.job, self.job]},
                       {"total_count": 101, "jobs": [self.job]}):
            self.data[key] = result
            with self.assertRaises(ValueError):
                verify(self.event, self.data.__getitem__)


    def test_rejects_inconsistent_job_attempt(self):
        for attempt in (1, True, "2"):
            with self.subTest(attempt=attempt):
                self.job["run_attempt"] = attempt
                with self.assertRaises(ValueError):
                    verify(self.event, self.data.__getitem__)
        del self.job["run_attempt"]
        self.test_accepts_exact_run()
        self.job["run_attempt"] = None
        self.test_accepts_exact_run()

    def test_rejects_missing_unfinished_or_duplicated_required_steps(self):
        steps = self.job["steps"]
        cases = [None, steps[1:], steps + [steps[0]],
                 [None] + steps,
                 [{**steps[0], "conclusion": "skipped"}] + steps[1:],
                 [{**steps[0], "status": "in_progress"}] + steps[1:]]
        for candidate in cases:
            with self.subTest(candidate=candidate):
                self.job["steps"] = candidate
                with self.assertRaises(ValueError):
                    verify(self.event, self.data.__getitem__)

    def test_success_summary_does_not_claim_candidate_or_deployment(self):
        sha, run_id, attempt = verify(self.event, self.data.__getitem__)
        self.assertEqual(source_summary(sha, run_id, attempt).splitlines(), [
            "### Production release evidence (source checks only)",
            f"- Source: verified ({sha}, Verify run {run_id}, attempt {attempt}).",
            "- Private deployment candidate: not evaluated in this workflow.",
            "- AWS deployment: not evaluated in this workflow.",
        ])

if __name__ == "__main__":
    unittest.main()
