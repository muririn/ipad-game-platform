"""Offline presence and supported syntax only; never redisplay the address."""

import os
import re

ENV_NAME = "BUDGET_ALERT_EMAIL"
MISSING = "ALERT_INPUT_MISSING"
INVALID = "ALERT_INPUT_FORMAT_INVALID"
FORMAT_OK = "ALERT_INPUT_FORMAT_OK"

_LOCAL = re.compile(r"[A-Za-z0-9_+%-]+(?:\.[A-Za-z0-9_+%-]+)*")
_LABEL = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?")


def classify(value: str | None) -> str:
    if value is None or value == "":
        return MISSING
    if len(value) > 254 or not value.isascii() or value.count("@") != 1:
        return INVALID
    local, domain = value.split("@")
    labels = domain.split(".")
    if (
        len(local) > 64
        or not _LOCAL.fullmatch(local)
        or len(labels) < 2
        or not all(_LABEL.fullmatch(label) for label in labels)
    ):
        return INVALID
    return FORMAT_OK


if __name__ == "__main__":
    result = classify(os.environ.get(ENV_NAME))
    print(result)
    raise SystemExit(0 if result == FORMAT_OK else 1)
