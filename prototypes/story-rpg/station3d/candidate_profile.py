"""Verify an explicit Station candidate in memory without changing historical compose."""
from collections.abc import Callable
from dataclasses import dataclass
from hashlib import sha256
from html.parser import HTMLParser
import re

from compose import defend

Portraits = tuple[bytes, bytes, bytes]


@dataclass(frozen=True, slots=True)
class CandidateProfile:
    name: str
    baseline: str
    portraits: tuple[str, str, str]
    station: str
    recovery: str
    final: str
    csp: str


@dataclass(frozen=True, slots=True)
class CandidateProducer:
    name: str
    standalone: Callable[[bytes, Portraits], bytes]
    recover: Callable[[bytes, bytes, Portraits], bytes]


class _HeadMetadata(HTMLParser):
    """Read the generated source policy, not the browser's effective policy."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.heads = 0
        self.in_head = False
        self.inert = []
        self.policies = []

    def handle_starttag(self, tag, attrs):
        if tag in {"template", "noscript", "textarea", "title"}:
            self.inert.append(tag)
        elif tag == "head" and not self.inert:
            self.heads += 1
            self.in_head = True
        elif tag == "body" and not self.inert:
            self.in_head = False
        if tag != "meta":
            return
        kinds = [value for name, value in attrs if name == "http-equiv"]
        if not any(value and value.strip().lower() == "content-security-policy" for value in kinds):
            return
        values = [value for name, value in attrs if name == "content"]
        if not self.in_head or self.inert or len(kinds) != 1 or len(values) != 1 or not values[0]:
            raise ValueError("candidate CSP must be unambiguous head metadata")
        self.policies.append(values[0])

    def handle_endtag(self, tag):
        if self.inert and self.inert[-1] == tag:
            self.inert.pop()
        elif tag == "head" and not self.inert:
            self.in_head = False


def _check(data, digest, label):
    if type(data) is not bytes or sha256(data).hexdigest() != digest:
        raise ValueError(f"candidate {label} digest mismatch")
    return data


def compose_candidate(*, requested: str, profile: CandidateProfile, producer: CandidateProducer,
                      baseline: bytes, portraits: Portraits) -> bytes:
    """Use a caller-trusted producer and independently reviewed pins; write nothing."""
    if not requested or requested != profile.name or requested != producer.name:
        raise ValueError("candidate profile mismatch")
    if type(profile.portraits) is not tuple or len(profile.portraits) != 3:
        raise ValueError("candidate portrait pins incomplete")
    pins = (profile.baseline, *profile.portraits, profile.station, profile.recovery, profile.final, profile.csp)
    if not all(isinstance(pin, str) and re.fullmatch(r"[0-9a-f]{64}", pin) for pin in pins):
        raise ValueError("candidate digest pins incomplete")
    if type(portraits) is not tuple or len(portraits) != 3:
        raise ValueError("candidate portrait inputs incomplete")

    _check(baseline, profile.baseline, "baseline")
    for raw, digest in zip(portraits, profile.portraits, strict=True):
        _check(raw, digest, "portrait")
    station = _check(producer.standalone(baseline, portraits), profile.station, "station")
    recovery = _check(producer.recover(baseline, station, portraits), profile.recovery, "recovery")
    final = _check(defend(recovery.decode("utf-8")).encode("utf-8"), profile.final, "final")
    metadata = _HeadMetadata()
    metadata.feed(final.decode("utf-8"))
    metadata.close()
    if metadata.heads != 1 or len(metadata.policies) != 1:
        raise ValueError("candidate requires exactly one head CSP policy")
    _check(metadata.policies[0].encode("utf-8"), profile.csp, "CSP")
    return final
