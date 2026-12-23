"""Synthetic fixtures; the historical v46 input is never accessed."""
from dataclasses import replace
from hashlib import sha256
import unittest

from candidate_profile import CandidateProducer, CandidateProfile, compose_candidate
from compose import defend

RECOVERY = (
    '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" '
    'content="script-src none; style-src none;"></head><body>'
    '<section><div><button>記録を残したまま新しく始める</button></div></section><script>'
    "const status=el('boot-192-status'),copy=el('boot-192-status-copy'),retry=el('station-retry');"
    """ function exit(){clear();if(portal.open)portal.close();open.focus({preventScroll:true});}
 open.addEventListener('click',()=>{if(portal.open)return;portal.showModal();back.focus({preventScroll:true});boot();});"""
    "portal.addEventListener('close',()=>{if(!portal.open){clear();open.focus({preventScroll:true});}});"
    '</script></body></html>'
).encode('utf-8')


def sha(raw):
    return sha256(raw).hexdigest()


class CandidateContract(unittest.TestCase):
    def fixture(self, name="synthetic-a"):
        baseline = name.encode()
        portraits = (b"neutral", b"happy", b"worried")
        station = baseline + b":station"
        calls = []

        def standalone(raw, images):
            self.assertEqual((raw, images), (baseline, portraits))
            calls.append("station")
            return station

        def recover(raw, prior, images):
            self.assertEqual((raw, prior, images), (baseline, station, portraits))
            calls.append("recovery")
            return RECOVERY

        profile = CandidateProfile(
            name, sha(baseline), tuple(map(sha, portraits)), sha(station),
            "10ef542f1643c96a011659aa11933d82929eb22c41b39de88cbd638609d81476",
            "166b00a457a4ace1f5b422d6f755966ca74f82cf6db0325f5dcb5bb2bf552ddd",
            "37a9a3918815738db60cb8845c255065e1bd5328bca5bab12fb15af6275b431c",
        )
        producer = CandidateProducer(name, standalone, recover)
        return dict(requested=name, profile=profile, producer=producer, baseline=baseline, portraits=portraits), calls

    def test_real_defend_final_and_head_metadata_are_pinned(self):
        args, calls = self.fixture()
        final = compose_candidate(**args)
        self.assertIn(b'id="station-launch-note"', final)
        self.assertIn(b"script-src 'sha256-", final)
        self.assertEqual(calls, ["station", "recovery"])
        other, other_calls = self.fixture("synthetic-b")
        self.assertEqual(final, compose_candidate(**other))
        self.assertEqual(other_calls, ["station", "recovery"])
        for swap in ({"requested": other["requested"]}, {"profile": other["profile"]}, {"producer": other["producer"]}):
            with self.subTest(swap=tuple(swap)), self.assertRaisesRegex(ValueError, "profile mismatch"):
                compose_candidate(**(args | swap))
        self.assertEqual(calls, ["station", "recovery"])

    def test_input_and_portraits_fail_before_transform(self):
        args, calls = self.fixture()
        for swap in ({"baseline": b"archive wrapper"}, {"portraits": args["portraits"][::-1]},
                     {"portraits": args["portraits"][:2]}, {"profile": replace(args["profile"], csp="")}):
            with self.subTest(swap=tuple(swap)), self.assertRaises(ValueError):
                compose_candidate(**(args | swap))
        self.assertEqual(calls, [])

    def test_each_stage_mismatch_fails_closed(self):
        for field, trace in (("station", ["station"]), ("recovery", ["station", "recovery"]),
                             ("final", ["station", "recovery"]), ("csp", ["station", "recovery"])):
            with self.subTest(field=field):
                args, calls = self.fixture()
                digest = sha(b"script-src none; style-src none;") if field == "csp" else "0" * 64
                args["profile"] = replace(args["profile"], **{field: digest})
                with self.assertRaisesRegex(ValueError, "digest mismatch"):
                    compose_candidate(**args)
                self.assertEqual(calls, trace)

    def test_missing_duplicate_outside_head_and_inert_policies_fail(self):
        meta = RECOVERY.split(b"<head>", 1)[1].split(b"</head>", 1)[0]
        variants = (
            RECOVERY.replace(meta, b""),
            RECOVERY.replace(meta, meta * 2),
            RECOVERY.replace(meta, b"").replace(b"<body>", b"<body>" + meta),
            RECOVERY.replace(meta, b"<template>" + meta + b"</template>"),
            RECOVERY.replace(meta, b"<noscript>" + meta + b"</noscript>"),
            RECOVERY.replace(b' content="', b' content="duplicate" content="'),
        )
        for raw in variants:
            with self.subTest(raw=raw[:120]):
                args, _ = self.fixture()
                final = defend(raw.decode()).encode()
                args["profile"] = replace(args["profile"], recovery=sha(raw), final=sha(final))
                args["producer"] = replace(args["producer"], recover=lambda *_, value=raw: value)
                with self.assertRaisesRegex(ValueError, "CSP"):
                    compose_candidate(**args)
