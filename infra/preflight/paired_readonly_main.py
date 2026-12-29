"""Local candidate entrypoint; not wired to any live workflow."""
import os
from pathlib import Path
import subprocess

import account_preflight as guard
import audit_held_storage as legacy
import historical_held_storage_audit as newer
import paired_storage_readonly as pair
from held_storage_cli import github, require_owner
from paired_aws_read_adapter import make_reader


def run(env, *, process, fetch):
    require_owner(env)
    if env.get("GITHUB_RUN_ATTEMPT") != "1":
        raise guard.Hold("PAIR_ATTEMPT")
    temp = Path(env["RUNNER_TEMP"])
    if not temp.is_absolute():
        raise guard.Hold("PAIR_ARTIFACT_PATH")
    artifact = temp / "held-original"
    def get(url, token):
        if url not in (legacy.URL, newer.URL):
            raise guard.Hold("PAIR_GITHUB_SCOPE")
        return fetch(url, token)
    aws_env = {key: env[key] for key in
               ("PATH", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN")}
    if not all(aws_env.values()):
        raise guard.Hold("PAIR_CREDENTIALS")
    aws_env.update(AWS_CONFIG_FILE="/dev/null", AWS_SHARED_CREDENTIALS_FILE="/dev/null",
                   AWS_EC2_METADATA_DISABLED="true", AWS_MAX_ATTEMPTS="1")
    def invoke(args):
        return process(args, env=aws_env, timeout=30, stdin=subprocess.DEVNULL,
                       stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=False)
    def read_bytes(name, limit):
        with (artifact / name).open("rb") as f:
            return f.read(limit + 1)
    return pair.reconcile_pair(env, get=get, read=make_reader(env["EXPECTED_ACCOUNT"],invoke=invoke),
                               raw=read_bytes("storage.template.json",51200),
                               manifest=read_bytes("storage.manifest.json",4096))


if __name__=="__main__":
    try:
        code = run(os.environ, process=subprocess.run, fetch=github)
    except Exception:
        code = "HOLD_PAIR_READ_UNCONFIRMED"
    print(code)
    raise SystemExit(0 if code=="OBSERVED_TWO_PINNED_NO_APPLY" else 2)
