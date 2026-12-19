import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';

const oid = /^[0-9a-f]{40}$/;
const limit = 128 * 1024;
const pathOk = (path) => typeof path === 'string' && path.length <= 240 && path.split('/').every(
  (part) => /^[a-zA-Z0-9._-]+$/.test(part) && !['.', '..', '.git'].includes(part.toLowerCase()),
);
const blobOk = (row) => row?.type === 'blob' && row.mode === '100644' &&
  typeof row.sha === 'string' && oid.test(row.sha) &&
  Number.isSafeInteger(row.size) && row.size >= 0 && row.size <= limit;

// pin is independently obtained from the authorized reader, not from the candidate.
export function verifyAcquiredFile(pin, commit, listing, path, payload) {
  if (!pathOk(path) || typeof pin?.commit !== 'string' || typeof pin.tree !== 'string' ||
      !oid.test(pin.commit) || !oid.test(pin.tree) || commit?.sha !== pin.commit ||
      commit.tree?.sha !== pin.tree || listing?.sha !== pin.tree || listing.truncated !== false ||
      !Array.isArray(listing.tree) || listing.tree.length > 4096) return false;
  const matches = listing.tree.filter((item) => typeof item?.path === 'string' &&
    item.path.toLowerCase() === path.toLowerCase());
  if (matches.length !== 1 || matches[0].path !== path || !blobOk(matches[0])) return false;
  const row = matches[0];
  if (payload?.sha !== row.sha || payload.encoding !== 'base64' || payload.git_lfs_pointer ||
      typeof payload.content !== 'string' || payload.content.length > 200000) return false;
  const canonical = payload.content.replace(/\r?\n/g, '');
  const bytes = Buffer.from(canonical, 'base64');
  return bytes.length === row.size && bytes.toString('base64') === canonical &&
    createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex') === row.sha;
}
