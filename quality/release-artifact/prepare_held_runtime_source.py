"""Build a private local Lambda candidate; never upload or authorize release."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from urllib.request import Request, build_opener
from zipfile import BadZipFile, ZipFile

from verify_production_source import NoRedirect, REPOSITORY, RESPONSE_LIMIT, REPO_ID, verify

ENTRIES = {"index.mjs", "THIRD-PARTY-NOTICES.txt"}
MAX_ZIP = 5 * 1024 * 1024
MAX_FILES = 10 * 1024 * 1024


def check(ok):
    if not ok:
        raise ValueError("Invalid local runtime candidate")


def bounded(path, limit):
    check(not path.is_symlink() and path.is_file())
    with path.open("rb") as fd:
        data = fd.read(limit + 1)
    check(0 < len(data) <= limit)
    return data


def digest(data):
    return hashlib.sha256(data).hexdigest()


def check_package(directory, lock):
    check({p.name for p in directory.iterdir()} == {"manifest.json", "lambda.zip"})
    manifest = json.loads(bounded(directory / "manifest.json", 128 * 1024))
    archive = directory / "lambda.zip"
    zipped = bounded(archive, MAX_ZIP)
    summary = {"name": "lambda.zip", "bytes": len(zipped), "sha256": digest(zipped)}
    check(manifest["zip"] == summary and manifest["runtime"] == "nodejs24.x"
          and manifest["handler"] == "index.handler" and manifest["packageLockSha256"] == digest(lock))
    with ZipFile(archive) as z:
        entries = z.infolist()
        check(len(entries) == len(ENTRIES) and {x.filename for x in entries} == ENTRIES
              and sum(x.file_size for x in entries) <= MAX_FILES)
        observed = []
        for name in sorted(ENTRIES):
            data = z.read(name)
            check(bool(data))
            observed.append({"name": name, "bytes": len(data), "sha256": digest(data)})
    check(len(observed) == len(ENTRIES) and sorted(manifest["files"], key=lambda x: x["name"]) == observed)
    return summary


def verify_pin(get, sha, run_id, attempt):
    check(re.fullmatch(r"[0-9a-f]{40}", sha) is not None and
          all(type(v) is int and 0 < v < 10**20 for v in (run_id, attempt)))
    record = get(f"/actions/runs/{run_id}")
    check(record["id"] == run_id and record["run_attempt"] == attempt and record["head_sha"] == sha)
    result = verify({"action": "completed", "repository": {"id": REPO_ID},
                     "workflow_run": record}, get)
    check(result == (sha, run_id, attempt))


def prepare(checkout, output, sha, run_id, attempt, get, build, check_checkout):
    check(checkout not in output.parents and output != checkout)
    verify_pin(get, sha, run_id, attempt)
    check_checkout(checkout, sha)
    output.mkdir(mode=0o700)
    try:
        package = output / "package"
        build(checkout, package)
        summary = check_package(package, bounded(checkout / "package-lock.json", 8 * MAX_ZIP))
        check_checkout(checkout, sha)
        verify_pin(get, sha, run_id, attempt)
        with (output / "receipt.json").open("x", encoding="utf-8") as f:
            json.dump({"schema": "ipad-game.held-runtime-local.v1", "repositoryId": REPO_ID,
                       "sourceSha": sha, "verifyRun": run_id, "verifyAttempt": attempt,
                       "lambdaZip": summary, "uploaded": False, "pairComplete": False}, f)
            f.write("\n")
    except BaseException:
        shutil.rmtree(output)
        raise


def clean_git(checkout, sha):
    def git(*args):
        return subprocess.check_output(("git", "-C", checkout, *args), timeout=15).strip()
    check(git("rev-parse", "--show-toplevel") == os.fsencode(checkout)
          and git("rev-parse", "HEAD") == sha.encode("ascii")
          and not git("status", "--porcelain", "--untracked-files=all"))


def build_package(checkout, package):
    # No release, cloud, npm, or GitHub token is passed to the packager.
    env = {k: os.environ[k] for k in ("PATH", "LANG", "LC_ALL", "TMPDIR") if k in os.environ}
    subprocess.run(("node", "server/runtime/package-lambda.mjs", package),
                   cwd=checkout, env=env, timeout=180, check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def read_github(path):
    req = Request(REPOSITORY + path, headers={"Accept": "application/vnd.github+json",
                                              "X-GitHub-Api-Version": "2022-11-28"})
    with build_opener(NoRedirect()).open(req, timeout=10) as resp:
        data = resp.read(RESPONSE_LIMIT + 1)
    check(len(data) <= RESPONSE_LIMIT)
    return json.loads(data)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source")
    cli.add_argument("sha")
    cli.add_argument("verify_run", type=int)
    cli.add_argument("verify_attempt", type=int)
    cli.add_argument("new_private_output")
    a = cli.parse_args()
    try:
        prepare(Path(a.source).resolve(strict=True), Path(a.new_private_output).absolute().parent.resolve(strict=True) / Path(a.new_private_output).name,
                a.sha, a.verify_run, a.verify_attempt, read_github, build_package, clean_git)
    except (BadZipFile, ValueError, TypeError, KeyError, OSError, subprocess.SubprocessError):
        sys.exit("HOLD: local candidate not prepared; check source, Verify attempt, checkout and package.")
    print("LOCAL_HELD_LAMBDA_CANDIDATE_ONLY")


if __name__ == "__main__":
    main()
