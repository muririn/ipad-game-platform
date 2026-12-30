"""No live AWS or GitHub calls."""
import unittest

from account_preflight import Hold
import held_zip_update_cli as cli
import held_zip_update_evidence as evidence
import stopped_storage_preview as storage
from test_stopped_storage_preview import ACCOUNT, STACK


class Transport(unittest.TestCase):
    NAME = "held-zip-artifacts-v1-123-1"
    CHANGE = (f"arn:aws:cloudformation:{storage.REGION}:{ACCOUNT}:changeSet/{NAME}/"
              "11111111-2222-3333-4444-555555555555")

    def cmd(self, lane, service, op, **kwargs):
        return cli.command(ACCOUNT, self.NAME, STACK, lane, service, op, kwargs)

    def test_fixed_region_and_exact_change_set(self):
        argv = self.cmd("execute", "cloudformation", "execute-change-set",
                        StackName=STACK, ChangeSetName=self.CHANGE)
        self.assertEqual(argv[:3], ["aws", "--region", storage.REGION])
        self.assertIn("--no-paginate", argv)
        with self.assertRaisesRegex(Hold, "ZIP_CLI_CHANGE_SET"):
            self.cmd("execute", "cloudformation", "execute-change-set",
                     StackName=STACK, ChangeSetName=self.CHANGE.replace(self.NAME, "other"))

    def test_read_cannot_write_and_no_delete_lane(self):
        with self.assertRaisesRegex(Hold, "ZIP_CLI_OPERATION"):
            self.cmd("read", "cloudformation", "execute-change-set", StackName=STACK)
        with self.assertRaisesRegex(Hold, "ZIP_CLI_OPERATION"):
            self.cmd("execute", "cloudformation", "delete-stack", StackName=STACK)

    def test_stack_and_bucket_are_scoped(self):
        with self.assertRaisesRegex(Hold, "ZIP_CLI_STACK"):
            self.cmd("read", "cloudformation", "describe-stacks", StackName="other")
        with self.assertRaisesRegex(Hold, "ZIP_CLI_BUCKET"):
            self.cmd("read", "s3api", "get-bucket-policy", Bucket=evidence.bucket_name(ACCOUNT),
                     ExpectedBucketOwner="999999999999")
