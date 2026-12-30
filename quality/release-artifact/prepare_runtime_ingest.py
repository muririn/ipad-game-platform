"""Prepare one exact immutable S3 ingest request; no AWS/credential operations."""
import base64
from datetime import datetime, timezone
import json
import re
import sys
from pathlib import Path
from verify_lambda_candidate import MAX, limited, members, unique, verify

REGION = "ap-northeast-1"

def request_for_digest(account, digest):
    if not isinstance(account, str) or not re.fullmatch(r"[0-9]{12}", account):
        raise ValueError("unverified target account")
    if not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise ValueError("invalid Lambda ZIP digest")
    return {
        "Bucket": f"ipad-game-lambda-artifacts-{account}-{REGION}",
        "Key": f"releases/runtime/sha256/{digest}/lambda.zip",
        "ExpectedBucketOwner": account,
        "IfNoneMatch": "*",
        "ChecksumAlgorithm": "SHA256",
        "ChecksumSHA256": base64.b64encode(bytes.fromhex(digest)).decode("ascii"),
        "ServerSideEncryption": "AES256",
        "ContentType": "application/zip",
    }

def prepare(account, pin, head, run, artifact, archive, now):
    verify(pin, head, run, artifact, archive, now)
    exact = members(archive, {"lambda.zip":MAX, "manifest.json":512*1024, "source-sha.txt":41})["lambda.zip"]
    return exact, request_for_digest(account, pin["lambda_sha256"])

def main(argv):
    created = []
    try:
        account, pin, head, run, artifact, archive, directory = argv
        owner = Path(directory)
        docs = [json.loads(limited(p, 512*1024), object_pairs_hook=unique)
                for p in [pin,head,run,artifact]]
        package, request = prepare(account,*docs,limited(archive,MAX),datetime.now(timezone.utc))
        owner.mkdir(mode=0o700, exist_ok=False)
        created.append(owner)
        for name, data in [("lambda.zip", package),("put-object.json", json.dumps(request,indent=2).encode()+b"\n")]:
            path = owner / name
            with path.open("xb") as f:
                created.append(path)
                f.write(data)
        print("IMMUTABLE_INGEST_PLAN_ONLY_NO_AWS")
        return 0
    except (ValueError, OSError, TypeError, KeyError, RuntimeError, OverflowError, AttributeError, EOFError) as exc:
        del exc
    except Exception:  # Unrecognized input (e.g. malformed ZIP), still fail closed.
        pass
    for path in reversed(created):
        try:
            path.rmdir() if path == created[0] else path.unlink()
        except OSError:
            pass
    print("HOLD: no AWS operation; candidate or target rejected",file=sys.stderr)
    return 2

if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
