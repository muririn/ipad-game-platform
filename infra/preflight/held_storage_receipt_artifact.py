"""Validate a bounded GitHub-hosted create receipt. All transport is injected."""
from datetime import timedelta
import hashlib
import io
import re
import stat
import zipfile

import held_storage_binding as binding
from held_storage_receipt import MAX_RECEIPT
from stopped_storage_preview import require

MEMBER = "preview-receipt.json"
MAX_ARCHIVE = 8192


def artifact_name(run, attempt):
    require(type(run) is int and 0 < run < 10**20 and type(attempt) is int and 0 < attempt < 10**10,
            "RECEIPT_ORIGIN")
    return f"held-storage-create-receipt-{run}-{attempt}"


def read_artifact(*, run, attempt, head, start, end, now, list_by_name, download):
    """Inputs come from a successful exact preview and the official Actions API, never an input URL."""
    name = artifact_name(run, attempt)
    listing = list_by_name(run, name)
    require(type(listing.get("total_count")) is int and listing["total_count"] == 1
            and isinstance(listing.get("artifacts"), list) and len(listing["artifacts"]) == 1,
            "RECEIPT_ORIGIN")
    item, = listing["artifacts"]
    origin = item.get("workflow_run") or {}
    size, ident, digest = (item.get(k) for k in ("size_in_bytes", "id", "digest"))
    require(item.get("name") == name and item.get("expired") is False
            and type(size) is int and 0 < size <= MAX_ARCHIVE
            and type(ident) is int and 0 < ident < 10**20
            and isinstance(digest, str) and re.fullmatch(r"sha256:[a-f0-9]{64}", digest)
            and origin.get("id") == run and origin.get("head_sha") == head
            and origin.get("head_branch") == "main"
            and all(origin.get(k) == binding.REPO_ID for k in ("repository_id", "head_repository_id")),
            "RECEIPT_ORIGIN")
    created, expires = (binding.aws_stamp(item.get(k)) for k in ("created_at", "expires_at"))
    # Artifact metadata has second precision; do not require the workflow's
    # earlier start time and the upload's time to differ.
    require(start <= created <= end <= now < expires and now - start <= timedelta(minutes=30), "RECEIPT_ORIGIN")
    raw = download(ident, MAX_ARCHIVE + 1)
    require(isinstance(raw, bytes) and len(raw) == size
            and hashlib.sha256(raw).hexdigest() == digest.removeprefix("sha256:"), "RECEIPT_ARCHIVE")
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            entries = archive.infolist()
            require(len(entries) == 1, "RECEIPT_ARCHIVE")
            entry, = entries
            require(entry.filename == entry.orig_filename == MEMBER
                    and not entry.is_dir() and not entry.flag_bits & 1
                    and stat.S_IFMT(entry.external_attr >> 16) in (0, stat.S_IFREG)
                    and entry.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                    and 0 < entry.file_size <= MAX_RECEIPT, "RECEIPT_ARCHIVE")
            with archive.open(entry) as file:
                receipt = file.read(MAX_RECEIPT + 1)
            require(len(receipt) == entry.file_size, "RECEIPT_ARCHIVE")
            return receipt
    except (OSError, EOFError, RuntimeError, zipfile.BadZipFile, NotImplementedError):
        require(False, "RECEIPT_ARCHIVE")
