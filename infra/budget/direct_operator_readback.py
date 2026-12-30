"""Verify the role and stack with a direct, named AWS CLI operator profile."""
import os
import re
import shutil
import subprocess
import sys

from monitor_role_diagnostic import snapshot, transport

HOLD = "HOLD_DIRECT_OPERATOR_PROFILE_OR_IDENTITY"
READY = re.compile(r"[A-Za-z0-9_+=,.@-]{1,64}")
PROFILE = re.compile(r"[A-Za-z0-9_-]{1,64}")


def require(condition):
    if not condition:
        raise ValueError(HOLD)


def verify_identity(account, expected_role, aws):
    require(re.fullmatch(r"[0-9]{12}", account))
    require(READY.fullmatch(expected_role))
    first = aws("sts", "get-caller-identity")
    role_base = f"arn:aws:sts::{account}:assumed-role/{expected_role}/"
    require(first.get("Account") == account)
    arn = first.get("Arn")
    require(isinstance(arn, str)
            and re.fullmatch(re.escape(role_base) + r"[A-Za-z0-9_+=,.@-]{2,64}", arn))
    return snapshot(account, aws, first)


def read_using_profile(binary, directory, profile, run=subprocess.run):
    require(PROFILE.fullmatch(profile))
    env = {k: v for k, v in os.environ.items()
           if k in {"PATH", "SYSTEMROOT", "WINDIR", "TMP", "TEMP", "TMPDIR", "LANG", "LC_ALL"}}
    # Resolve identity via the operator's named profile, not ambient keys, endpoint
    # overrides, runner OIDC inputs, or a different profile.
    env.update(HOME=directory, USERPROFILE=directory, AWS_EC2_METADATA_DISABLED="true",
               AWS_IGNORE_CONFIGURED_ENDPOINT_URLS="true", AWS_MAX_ATTEMPTS="1", AWS_PAGER="")
    require(directory and os.path.isabs(directory))
    sources = []
    for key in ("login_session", "sso_session"):
        answer = run([binary, "--profile", profile, "configure", "get", key],
                     env=env, timeout=10, stdin=subprocess.DEVNULL, capture_output=True)
        if answer.returncode == 0 and answer.stdout.strip() and not answer.stderr.strip():
            sources.append(key)
        else:
            require(answer.returncode == 1 and not answer.stdout.strip() and not answer.stderr.strip())
    require(len(sources) == 1)

    def with_profile(cmd, **kwargs):
        require(cmd[0] == binary)
        return run([cmd[0], "--profile", profile, *cmd[1:]], **kwargs)

    return transport(binary, env, run=with_profile)


def main():
    try:
        require(len(sys.argv) == 4 and os.environ.get("GITHUB_ACTIONS", "").lower() != "true"
                and not os.environ.get("GITHUB_RUN_ID") and not os.environ.get("ACTIONS_ID_TOKEN_REQUEST_URL"))
        profile, account, role = sys.argv[1:]
        require(re.fullmatch(r"[0-9]{12}", account) and READY.fullmatch(role) and PROFILE.fullmatch(profile))
        binary = shutil.which("aws")
        require(binary)
        home = os.path.expanduser("~")
        aws = read_using_profile(os.path.abspath(binary), home, profile)
        result = verify_identity(account, role, aws)
        print(result)
        return int(result.startswith("HOLD_"))
    except Exception:
        print(HOLD)
        return 1


if __name__ == "__main__":
    sys.exit(main())
