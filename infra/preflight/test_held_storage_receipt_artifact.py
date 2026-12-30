import hashlib
import io
import unittest
import zipfile

from account_preflight import Hold
import held_storage_receipt_artifact as archive
from audit_held_storage import stamp


def package(*files):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", compression=zipfile.ZIP_DEFLATED) as f:
        for name, value in files:
            f.writestr(name, value)
    return b.getvalue()


class ReceiptArchive(unittest.TestCase):
    def read(self, raw=None, meta=None, origin=None, listing=None, guard=None):
        run, attempt, head = 123, 1, "a" * 40
        raw = package((archive.MEMBER, b"sample")) if raw is None else raw
        item = dict(id=5, name=archive.artifact_name(run, attempt), expired=False,
                    size_in_bytes=len(raw), digest="sha256:" + hashlib.sha256(raw).hexdigest(),
                    created_at="2026-12-30T09:20:01Z", expires_at="2026-12-31T09:20:01Z",
                    workflow_run=dict(id=run, head_sha=head, head_branch="main",
                                      repository_id=archive.binding.REPO_ID,
                                      head_repository_id=archive.binding.REPO_ID) | (origin or {})) | (meta or {})

        def get(num, name):
            self.assertEqual((num, name), (run, archive.artifact_name(run, attempt)))
            return dict(total_count=1, artifacts=[item]) | (listing or {})

        def download(ident, limit):
            if guard:
                self.fail("Invalid metadata reached download")
            self.assertEqual((ident, limit), (5, 8193))
            return raw
        return archive.read_artifact(run=run, attempt=attempt, head=head,
                    start=stamp("2026-12-30T09:20:00Z"), end=stamp("2026-12-30T09:20:30Z"),
                    now=stamp("2026-12-30T09:20:31Z"), list_by_name=get, download=download)

    def test_valid_receipt(self):
        self.assertEqual(self.read(), b"sample")

    def test_foreign_old_duplicate_or_oversized_before_download(self):
        for args in (dict(origin={"head_repository_id": 1}), dict(origin={"id": 122}),
                     dict(meta={"expired": True}), dict(meta={"name": "other"}),
                     dict(meta={"created_at": "2026-12-30T09:19:59Z"}),
                     dict(meta={"size_in_bytes": 8193}), dict(listing={"total_count": 2})):
            with self.subTest(args=args), self.assertRaises(Hold):
                self.read(guard=True, **args)

    def test_archive_digest_path_extra_payload_and_limit(self):
        for args in (dict(meta={"digest": "sha256:"+"b"*64}), dict(raw=b"not zip"),
                     dict(raw=package(("../"+archive.MEMBER,b"sample"))),
                     dict(raw=package((archive.MEMBER,b"a"*2049))),
                     dict(raw=package((archive.MEMBER,b"sample"),("secret",b"other")))):
            with self.subTest(args=args), self.assertRaises(Hold):
                self.read(**args)
