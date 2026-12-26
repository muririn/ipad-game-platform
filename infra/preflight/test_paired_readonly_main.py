import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
import paired_readonly_main as m
import test_historical_held_storage_audit as fx
from account_preflight import Hold

class Tests(TestCase):
    def test_wrong_attempt_never_opens_artifact_or_adapters(self):
        _,env,_,_=fx.HistoricalAudit().fixture(1,None)
        env["GITHUB_RUN_ATTEMPT"]="2"
        with patch.object(Path,"open") as op, self.assertRaisesRegex(Hold,"PAIR_ATTEMPT"):
            m.run(env,process=self.fail,fetch=self.fail)
        op.assert_not_called()

    def test_credentials_are_confined_to_runner(self):
        _,env,_,_=fx.HistoricalAudit().fixture(1,None)
        calls=[]
        def proc(args, **kwargs):
            calls.append((args,kwargs))
            return None
        def inspect(env, *, get, read, raw, manifest):
            self.assertEqual((raw,manifest),(b"sample",b"manifest"))
            with self.assertRaisesRegex(Hold,"PAIR_GITHUB_SCOPE"):
                get("https://example.invalid/",env["AUDIT_GITHUB_TOKEN"])
            # Probe the runner with a valid command; proc is a fake, not a subprocess.
            import test_stopped_storage_preview as data
            with self.assertRaisesRegex(Hold,"PAIR_ADAPTER_RESPONSE"):
                read("cloudformation","list-change-sets",StackName=data.STACK)
            return "fixture"
        with TemporaryDirectory() as root:
            bundle=Path(root)/"held-original";bundle.mkdir()
            (bundle/"storage.template.json").write_bytes(b"sample")
            (bundle/"storage.manifest.json").write_bytes(b"manifest")
            env.update(GITHUB_RUN_ATTEMPT="1",RUNNER_TEMP=root,PATH=os.defpath,
                       AWS_ACCESS_KEY_ID="test",AWS_SECRET_ACCESS_KEY="test",AWS_SESSION_TOKEN="test",
                       AWS_ENDPOINT_URL="https://example.invalid")
            with patch.object(m.pair,"reconcile_pair",inspect):
                self.assertEqual(m.run(env,process=proc,fetch=self.fail),"fixture")
        self.assertEqual(len(calls),1)
        _,kw=calls[0]
        self.assertNotIn("AWS_ENDPOINT_URL",kw["env"])
        self.assertNotIn("AUDIT_GITHUB_TOKEN",kw["env"])
        self.assertEqual(kw["env"]["AWS_EC2_METADATA_DISABLED"],"true")
        self.assertEqual(kw["timeout"],30)
