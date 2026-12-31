import copy
import sys
import unittest
from pathlib import Path

from held_runtime_window import (observe_latch, observe_runtime_bucket, one_attempt, protected_cli_reader,
                                 render_live_policy, require_window)

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "infra/bootstrap/release-isolation"))
from make import template
from one_zip_window import utc, window_template


class HeldRuntimeWindowTests(unittest.TestCase):
    def setUp(self):
        self.digest = "a" * 64
        self.sha = "b" * 40
        self.start = "2030-01-02T03:04:00Z"
        self.expiry = "2030-01-02T03:09:00Z"
        self.now = utc("2030-01-02T03:05:00Z")
        self.evidence = {
            "schema": "ipad-game.held-runtime-window.v1",
            "account": "111122223333", "region": "ap-northeast-1",
            "source": {"sha": self.sha, "run": 17, "attempt": 1},
            "window": {"sha256": self.digest, "start": self.start, "expiry": self.expiry},
            "observedAt": "2030-01-02T03:04:45Z",
            "attachments": {"roles": ["ipad-game-runtime-ingest", "ipad-game-static-publisher"],
                            "groups": [], "users": [], "truncated": False},
            "observedPolicy": {
                "arn": "arn:aws:iam::111122223333:policy/ipad-game/budget/ipad-game-release-latch-tokyo-v1",
                "beforeDefault": "v2", "version": "v2", "afterDefault": "v2",
                "document": render_live_policy(window_template(self.digest, self.start, self.expiry), "111122223333"),
            },
            "stopped": template(), "active": window_template(self.digest, self.start, self.expiry),
            "distributionEnabled": False, "existingVersions": 0, "existingDeleteMarkers": 0,
        }

    def validate(self, evidence=None, now=None):
        return require_window(self.evidence if evidence is None else evidence,
                              "111122223333", self.sha, 17, 1, self.digest, now or self.now,
                              template, window_template, utc)

    def test_fresh_exact_state(self):
        self.assertEqual(self.validate(), utc("2030-01-02T03:05:45Z"))

    def test_expiry_and_freshness_and_missing_clock_are_distinct_holds(self):
        for now in ("2030-01-02T03:04:44Z", "2030-01-02T03:05:46Z", self.expiry):
            with self.subTest(now=now), self.assertRaises(ValueError):
                self.validate(now=utc(now))
        self.evidence["observedAt"] = "2030-01-02T03:08:15Z"
        with self.assertRaises(ValueError):
            self.validate(now=utc("2030-01-02T03:08:16Z"))

    def test_one_object_account_source_and_canonical_policies_required(self):
        for k, v in {
            "source": {"sha": self.sha, "run": 17, "attempt": True},
            "account": "999900001111", "region": "us-east-1",
            "attachments": {"roles": ["ipad-game-runtime-ingest"], "groups": [], "users": [], "truncated": True},
            "distributionEnabled": True,
            "stopped": {}, "active": template(), "existingVersions": 1,
            "existingDeleteMarkers": False,
        }.items():
            with self.subTest(key=k), self.assertRaises(ValueError):
                self.validate(self.evidence | {k: v})
        altered = copy.deepcopy(self.evidence)
        altered["active"]["Resources"]["ReleaseStop"]["Properties"]["PolicyDocument"]["Statement"].pop()
        with self.assertRaises(ValueError):
            self.validate(altered)


    def test_effective_default_policy_and_attachments_are_required(self):
        live = self.evidence["observedPolicy"]
        for field, value in (
            ("beforeDefault", "v1"), ("afterDefault", "v3"), ("version", "v0"),
            ("arn", live["arn"].replace("111122223333", "222233334444")),
            ("document", render_live_policy(template(), "111122223333")),
        ):
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.validate(self.evidence | {"observedPolicy": live | {field: value}})
        with self.assertRaises(ValueError):
            self.validate(self.evidence | {"attachments": self.evidence["attachments"] | {"users": ["extra"]}})


class OneAttemptTests(unittest.TestCase):
    def exercise(self, *, expired=False, bad_put=False, bad_read=False, moved_main=False):
        request = {"Bucket": "synthetic", "Key": "one", "ExpectedBucketOwner": "111122223333",
                   "ChecksumSHA256": "digest", "IfNoneMatch": "*"}
        reply = {"ChecksumSHA256": "digest", "ServerSideEncryption": "AES256", "VersionId": "one-version"}
        data = b"immutable"
        events = []
        def bind():
            events.append("bind")
            return request, b"other" if moved_main and events.count("bind") == 2 else data
        def confirm():
            events.append("confirm")
            return 0 if expired else 2
        def put_once(given, body):
            events.append("put")
            self.assertEqual((given, body), (request, data))
            if bad_put:
                raise OSError("unknown write outcome")
            return reply
        def get_exact(given):
            events.append("get")
            self.assertEqual(given, {"Bucket": "synthetic", "Key": "one",
                                      "ExpectedBucketOwner": "111122223333",
                                      "VersionId": "one-version", "ChecksumMode": "ENABLED"})
            return reply | {"ContentLength": len(data)}, b"other" if bad_read else data
        def publish(given):
            events.append("publish")
            self.assertEqual(given["versionId"], "one-version")
        fn = lambda: one_attempt(bind=bind, confirm=confirm, put_once=put_once,
                                 get_exact=get_exact, publish=publish, clock=lambda: 1)
        return events, fn

    def test_only_exact_version_get_after_single_put(self):
        events, fn = self.exercise()
        fn()
        self.assertEqual(events, ["bind", "confirm", "put", "get", "bind", "publish"])

    def test_ambiguous_put_is_never_retried(self):
        events, fn = self.exercise(bad_put=True)
        with self.assertRaises(OSError):
            fn()
        self.assertEqual(events, ["bind", "confirm", "put"])

    def test_expired_window_and_failed_readback_and_changed_main_stop(self):
        for args, expected in (
            ({"expired": True}, ["bind", "confirm"]),
            ({"bad_read": True}, ["bind", "confirm", "put", "get"]),
            ({"moved_main": True}, ["bind", "confirm", "put", "get", "bind"]),
        ):
            with self.subTest(args=args):
                events, fn = self.exercise(**args)
                with self.assertRaises(ValueError):
                    fn()
                self.assertEqual(events, expected)


class ObserveLatchTests(unittest.TestCase):
    account = "111122223333"
    arn = "arn:aws:iam::111122223333:policy/ipad-game/budget/ipad-game-release-latch-tokyo-v1"

    def exercise(self, *, next_version="v2", truncated=False, groups=None, boundary=0):
        calls = []
        def read(name, params):
            calls.append(name)
            expected = {"PolicyArn": self.arn}
            if name == "GetPolicyVersion":
                expected["VersionId"] = "v2"
            self.assertEqual(params, expected)
            if name == "GetPolicy":
                return {"Policy": {"Arn": self.arn, "IsAttachable": True, "AttachmentCount": 2,
                                   "PermissionsBoundaryUsageCount": boundary,
                                   "DefaultVersionId": next_version if calls.count(name) > 1 else "v2"}}
            if name == "GetPolicyVersion":
                return {"PolicyVersion": {"VersionId": "v2", "IsDefaultVersion": True, "Document": {}}}
            self.assertEqual(name, "ListEntitiesForPolicy")
            return {"IsTruncated": truncated, "PolicyGroups": groups or [], "PolicyUsers": [],
                    "PolicyRoles": [{"RoleName": "ipad-game-static-publisher"},
                                    {"RoleName": "ipad-game-runtime-ingest"}]}
        return calls, read

    def test_rechecks_exact_default_and_complete_attachments(self):
        calls, read = self.exercise()
        got = observe_latch(read, self.account)
        self.assertEqual(got["observedPolicy"]["afterDefault"], "v2")
        self.assertEqual(got["attachments"]["roles"], ["ipad-game-runtime-ingest", "ipad-game-static-publisher"])
        self.assertEqual(calls, ["GetPolicy", "GetPolicyVersion", "ListEntitiesForPolicy", "GetPolicy"])

    def test_drift_and_hidden_attachments_and_boundary_hold(self):
        for opts in ({"next_version": "v3"}, {"truncated": True}, {"groups": [{}]}, {"boundary": 1}):
            with self.subTest(opts=opts), self.assertRaises(ValueError):
                _, read = self.exercise(**opts)
                observe_latch(read, self.account)


class ObserveRuntimeBucketTests(unittest.TestCase):
    def exercise(self, listing_delta=None, status="Enabled", blocked=True):
        calls = []
        account = "111122223333"
        sha = "a" * 64
        name = "ipad-game-lambda-artifacts-111122223333-ap-northeast-1"
        key = f"releases/runtime/sha256/{sha}/lambda.zip"
        def read(op, params):
            calls.append(op)
            scope = {"Bucket": name, "ExpectedBucketOwner": account}
            self.assertEqual(params, scope if op != "ListObjectVersions" else scope | {
                "Prefix": key, "MaxKeys": 2,
            })
            if op == "GetBucketVersioning":
                return {"Status": status}
            if op == "GetPublicAccessBlock":
                return {"PublicAccessBlockConfiguration": {
                    "BlockPublicAcls": True, "IgnorePublicAcls": True,
                    "BlockPublicPolicy": True, "RestrictPublicBuckets": blocked,
                }}
            self.assertEqual(op, "ListObjectVersions")
            return {"IsTruncated": False, "Prefix": key, "Name": name} | (listing_delta or {})
        return calls, lambda: observe_runtime_bucket(read, account, sha)

    def test_expected_private_versioned_exact_key(self):
        calls, run = self.exercise()
        self.assertEqual(run(), {"existingVersions": 0, "existingDeleteMarkers": 0})
        self.assertEqual(calls, ["GetBucketVersioning", "GetPublicAccessBlock", "ListObjectVersions"])

    def test_existing_version_delete_marker_or_partial_listing_holds(self):
        for update in ({"IsTruncated": True}, {"NextKeyMarker": "x"}, {"Prefix": ""},
                       {"Versions": [{}]}, {"DeleteMarkers": [{}]}, {"Versions": None}):
            with self.subTest(update=update), self.assertRaises(ValueError):
                _, run = self.exercise(update)
                run()
        for opts in ({"status": "Suspended"}, {"blocked": 1}):
            with self.subTest(opts=opts), self.assertRaises(ValueError):
                _, run = self.exercise(**opts)
                run()


class ProtectedCliTests(unittest.TestCase):
    def test_fixed_no_pagination_or_endpoint_override(self):
        import subprocess
        from unittest.mock import patch
        def run(args, **kwargs):
            self.assertIn("--no-paginate", args)
            self.assertEqual(args[1:5], ["--profile", "operator", "--region", "ap-northeast-1"])
            self.assertEqual(args[-2:], ["sts", "get-caller-identity"])
            self.assertNotIn("AWS_ACCESS_KEY_ID", kwargs["env"])
            self.assertNotIn("AWS_ENDPOINT_URL", kwargs["env"])
            self.assertEqual(kwargs["env"]["AWS_IGNORE_CONFIGURED_ENDPOINT_URLS"], "true")
            self.assertEqual(kwargs["stderr"], subprocess.DEVNULL)
            return subprocess.CompletedProcess(args, 0, b'{"Account":"111122223333"}')
        with patch.dict("os.environ", {"AWS_ACCESS_KEY_ID": "abc", "AWS_ENDPOINT_URL": "ignored"}):
            got = protected_cli_reader("operator", run=run)("GetCallerIdentity", {})
        self.assertEqual(got["Account"], "111122223333")

    def test_write_unknown_key_and_repeated_json_keys_are_rejected(self):
        import subprocess
        read = protected_cli_reader("operator", run=lambda a, **kw: subprocess.CompletedProcess(
            a, 0, b'{"Account":"111122223333","Account":"000011112222"}'))
        for op, params in (("PutObject", {}), ("GetCallerIdentity", {"EndpointUrl": "hidden"}),
                           ("GetCallerIdentity", {})):
            with self.subTest(op=op, params=params), self.assertRaises(ValueError):
                read(op, params)


if __name__ == "__main__":
    unittest.main()
