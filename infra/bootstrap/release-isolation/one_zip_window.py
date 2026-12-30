"""Render an offline candidate; never open an AWS session or attach a policy."""

import argparse
import json
import re
from datetime import UTC, datetime

from make import REGION, sub, template

STAGE = "ONE_ZIP_WINDOW_TEMPLATE_ONLY"
MAX_SECONDS = 15 * 60
POLICY = "ReleaseStop"


def utc(value):
    if type(value) is not str or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z", value):
        raise ValueError("Expected second-precision UTC timestamps")
    return datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC)


def deny(match, condition=None):
    return {"Effect": "Deny", "Action": ["s3:PutObject"], **match,
            **({"Condition": condition} if condition else {})}


def window_template(digest, start, expiry):
    if type(digest) is not str or not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise ValueError("Expected one lowercase SHA-256 digest")
    duration = (utc(expiry) - utc(start)).total_seconds()
    if not 0 < duration <= MAX_SECONDS:
        raise ValueError("Expected a positive upload window of up to 15 minutes")
    candidate = template()
    key = sub("arn:${AWS::Partition}:s3:::ipad-game-lambda-artifacts-${AWS::AccountId}-"
              + REGION + "/releases/runtime/sha256/" + digest + "/lambda.zip")
    principal = sub("arn:${AWS::Partition}:iam::${AWS::AccountId}:role/ipad-game/release/ipad-game-runtime-ingest")
    selected = {"Resource": [key]}
    candidate["Resources"][POLICY]["Properties"]["PolicyDocument"]["Statement"] = [
        deny({"NotResource": [key]}),
        deny(selected, {"ArnNotEquals": {"aws:PrincipalArn": principal}}),
        deny(selected, {"DateLessThan": {"aws:CurrentTime": start}}),
        deny(selected, {"DateGreaterThanEquals": {"aws:CurrentTime": expiry}}),
        deny(selected, {"Null": {"aws:CurrentTime": "true"}}),
        deny(selected, {"StringNotEquals": {"s3:if-none-match": "*"}}),
        deny(selected, {"Null": {"s3:if-none-match": "true"}}),
    ]
    return candidate


def main():
    parser = argparse.ArgumentParser(description=STAGE)
    parser.add_argument("--sha256", required=True)
    parser.add_argument("--start", required=True)
    parser.add_argument("--expiry", required=True)
    args = parser.parse_args()
    try:
        print(json.dumps(window_template(args.sha256, args.start, args.expiry), indent=2))
    except ValueError as err:
        parser.error(str(err))


if __name__ == "__main__":
    main()
