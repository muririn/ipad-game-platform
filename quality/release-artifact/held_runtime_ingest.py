"""Plan an exact held ZIP upload and verify separately obtained readback. No AWS calls."""

import argparse
import json
import os
from pathlib import Path
import re
import sys

from prepare_held_runtime_source import MAX_ZIP, bounded, check, digest, read_github, verify_pin
from prepare_runtime_ingest import request_for_digest
from verify_lambda_candidate import unique
from verify_production_source import REPO_ID


def read_json(path):
    return json.loads(bounded(path, 128 * 1024), object_pairs_hook=unique)


def local_zip(account, sha, run, attempt, independent_digest, receipt, data, get):
    request = request_for_digest(account, independent_digest)
    verify_pin(get, sha, run, attempt)
    check(receipt == {
        "schema": "ipad-game.held-runtime-local.v1", "repositoryId": REPO_ID,
        "sourceSha": sha, "verifyRun": run, "verifyAttempt": attempt,
        "lambdaZip": {"name": "lambda.zip", "bytes": len(data), "sha256": independent_digest},
        "uploaded": False, "pairComplete": False,
    })
    check(receipt["uploaded"] is False and receipt["pairComplete"] is False
          and all(type(x) is int for x in (receipt["repositoryId"], receipt["verifyRun"],
                                          receipt["verifyAttempt"], receipt["lambdaZip"]["bytes"]))
          and 0 < len(data) <= MAX_ZIP and digest(data) == independent_digest)
    return request


def same_object_headers(reply, checksum):
    check(isinstance(reply, dict) and reply.get("ChecksumSHA256") == checksum
          and reply.get("ChecksumType", "FULL_OBJECT") == "FULL_OBJECT"
          and reply.get("ServerSideEncryption") == "AES256"
          and reply.get("DeleteMarker", False) is False)


def get_request(put_request, saved):
    same_object_headers(saved, put_request["ChecksumSHA256"])
    version = saved.get("VersionId")
    check(isinstance(version, str) and version.lower() != "null"
          and re.fullmatch(r"[A-Za-z0-9._+/-]{1,1024}", version) is not None)
    return {key: put_request[key] for key in ("Bucket", "Key", "ExpectedBucketOwner")} | {
        "VersionId": version, "ChecksumMode": "ENABLED",
    }


def descriptor(put_request, saved, returned, downloaded, expected):
    request = get_request(put_request, saved)
    same_object_headers(returned, put_request["ChecksumSHA256"])
    check(returned.get("VersionId") == request["VersionId"]
          and type(returned.get("ContentLength")) is int
          and returned["ContentLength"] == len(expected)
          and downloaded == expected)
    return {"bucket": request["Bucket"], "key": request["Key"],
            "versionId": request["VersionId"], "checksumSHA256": put_request["ChecksumSHA256"]}


def new_json(path, obj):
    # Serialize before opening; refuse any existing result, including a symlink.
    data = json.dumps(obj, indent=2) + "\n"
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(data)
    except OSError:
        path.unlink()
        raise


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("stage", choices=("put-input", "get-input", "descriptor"))
    cli.add_argument("candidate", type=Path)
    cli.add_argument("account")
    cli.add_argument("sha")
    cli.add_argument("verify_run", type=int)
    cli.add_argument("verify_attempt", type=int)
    cli.add_argument("independent_zip_sha")
    cli.add_argument("output", type=Path)
    cli.add_argument("--put-reply", type=Path)
    cli.add_argument("--get-reply", type=Path)
    cli.add_argument("--downloaded", type=Path)
    a = cli.parse_args()
    try:
        expected = bounded(a.candidate / "package" / "lambda.zip", MAX_ZIP)
        put = local_zip(a.account, a.sha, a.verify_run, a.verify_attempt, a.independent_zip_sha,
                        read_json(a.candidate / "receipt.json"), expected, read_github)
        if a.stage == "put-input":
            check(a.put_reply is None and a.get_reply is None and a.downloaded is None)
            output = put
        elif a.stage == "get-input":
            check(a.put_reply is not None and a.get_reply is None and a.downloaded is None)
            output = get_request(put, read_json(a.put_reply))
        else:
            check(a.put_reply is not None and a.get_reply is not None and a.downloaded is not None)
            output = descriptor(put, read_json(a.put_reply), read_json(a.get_reply),
                                bounded(a.downloaded, MAX_ZIP), expected)
        new_json(a.output, output)
    except (ValueError, TypeError, KeyError, OSError):
        sys.exit("HOLD: current-source, object-version, checksum, or private input not accepted.")
    print("LOCAL_S3_HANDOFF_ONLY_NO_AWS")


if __name__ == "__main__":
    main()
