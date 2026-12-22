"""Read-only source check: passing main CI does not authorize production writes."""

import json
import os
import re
import sys
from urllib.request import HTTPRedirectHandler, Request, build_opener

REPOSITORY = "https://api.github.com/repos/muririn/ipad-game-platform"
REPO_ID = 1499292716
VERIFY_ID = 456588732
VERIFY_PATH = ".github/workflows/verify.yml"
RESPONSE_LIMIT = 2 * 1024 * 1024
REQUIRED_STEPS = (
    "Run npm ci", "Lint", "Type check", "Unit tests", "Build",
    "Package and verify Lambda release candidate",
)


def require(ok):
    if not ok:
        raise ValueError("Release source ineligible")


def verify(event, get):
    trigger = event["workflow_run"]
    run_id, attempt, sha = (trigger[k] for k in ("id", "run_attempt", "head_sha"))
    require(all(type(v) is int and 0 < v < 10**20 for v in (run_id, attempt)))
    require(isinstance(sha, str) and re.fullmatch(r"[0-9a-f]{40}", sha))

    def matching(run):
        return (
            run["id"] == run_id
            and run["run_attempt"] == attempt
            and run["repository"]["id"] == REPO_ID
            and run["head_repository"]["id"] == REPO_ID
            and run["workflow_id"] == VERIFY_ID
            and run["path"] == VERIFY_PATH
            and run["event"] == "push"
            and run["head_branch"] == "main"
            and run["head_sha"] == sha
            and run["status"] == "completed"
            and run["conclusion"] == "success"
        )

    def current():
        ref = get("/git/ref/heads/main")
        if not isinstance(ref, dict) or ref.get("ref") != "refs/heads/main":
            return False
        target = ref.get("object")
        return (isinstance(target, dict) and target.get("type") == "commit"
                and target.get("sha") == sha)

    require(event["action"] == "completed" and event["repository"]["id"] == REPO_ID)
    require(matching(trigger) and get("")["id"] == REPO_ID and current())
    path = f"/actions/runs/{run_id}"
    require(matching(get(path)))
    results = get(f"{path}/attempts/{attempt}/jobs?per_page=100")
    jobs = results["jobs"]
    require(isinstance(jobs, list) and results["total_count"] == len(jobs) <= 100)
    required = [j for j in jobs if j["name"] == "Local checks"]
    require(len(required) == 1)
    job = required[0]
    require(
        job["run_id"] == run_id
        and (job.get("run_attempt") is None or (
            type(job["run_attempt"]) is int and job["run_attempt"] == attempt
        ))
        and job["head_sha"] == sha
        and job["status"] == "completed"
        and job["conclusion"] == "success"
    )
    steps = job.get("steps")
    require(isinstance(steps, list) and all(isinstance(step, dict) for step in steps))
    for name in REQUIRED_STEPS:
        matches = [step for step in steps if step.get("name") == name]
        require(
            len(matches) == 1
            and matches[0].get("status") == "completed"
            and matches[0].get("conclusion") == "success"
        )
    require(matching(get(path)) and current())
    return sha, run_id, attempt


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def source_summary(sha, run_id, attempt):
    """Summarize this verifier's scope; do not infer other workflow results."""
    return "\n".join((
        "### Production release evidence (source checks only)",
        f"- Source: verified ({sha}, Verify run {run_id}, attempt {attempt}).",
        "- Private deployment candidate: not evaluated in this workflow.",
        "- AWS deployment: not evaluated in this workflow.",
    ))


def run():
    if os.environ.get("GITHUB_EVENT_NAME") != "workflow_run":
        raise ValueError("Unexpected event")
    token = os.environ["GH_TOKEN"]
    require(bool(token))
    opener = build_opener(NoRedirect())

    def get(path):
        req = Request(REPOSITORY + path, headers={
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {token}",
            "X-GitHub-Api-Version": "2022-11-28",
        })
        with opener.open(req, timeout=10) as resp:
            payload = resp.read(RESPONSE_LIMIT + 1)
        require(len(payload) <= RESPONSE_LIMIT)
        return json.loads(payload)

    with open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as src:
        sha, run_id, attempt = verify(json.load(src), get)
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as out:
        print(source_summary(sha, run_id, attempt), file=out)


if __name__ == "__main__":
    try:
        run()
    except (KeyError, TypeError, ValueError, OSError):
        print("HOLD: no authoritative matching successful Verify for current main.", file=sys.stderr)
        sys.exit(1)
