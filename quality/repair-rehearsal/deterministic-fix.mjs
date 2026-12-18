/** Isolated verifier: compares trusted in-memory diff evidence; never writes or runs code. */
import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';

const commit = /^[a-f0-9]{40}$/;
const maxFieldBytes = 65536;
const supportedPath = 'src/Breakout.tsx';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const hold = reason => ({status:'HOLD', reason});

export function inspectDeterministicFix(input, pinned) {
  if (!input || !pinned || typeof pinned.base !== 'string' || typeof pinned.head !== 'string' ||
      !commit.test(pinned.base) || !commit.test(pinned.head) || pinned.base === pinned.head ||
      input.base !== pinned.base || input.head !== pinned.head) return hold('REVISION');
  if (!Array.isArray(input.changes) || input.changes.length !== 1) return hold('SCOPE');
  const [patch] = input.changes;
  if (patch?.path !== supportedPath || patch.operation !== 'modify' ||
      patch.beforeMode !== '100644' || patch.afterMode !== '100644') return hold('SCOPE');
  if (!Buffer.isBuffer(patch.before) || !Buffer.isBuffer(patch.after) || patch.before.length < 2 ||
      patch.before.length >= maxFieldBytes || patch.after.length > maxFieldBytes ||
      patch.before.includes(0) || patch.before.includes(13) ||
      !Buffer.from(patch.before.toString('utf8'),'utf8').equals(patch.before)) return hold('SOURCE_BYTES');
  // The one supported recipe restores a final newline after a closing brace.
  // Never strip whitespace, reorder, format, run a model, or execute supplied code.
  if (patch.before.at(-1) !== 0x7d ||
      patch.after.length !== patch.before.length + 1 ||
      patch.after.at(-1) !== 0x0a || !patch.after.subarray(0,-1).equals(patch.before)) {
    return hold('NOT_DETERMINISTIC_RECIPE');
  }
  return {status:'OFFLINE_FIX_MATCH_ONLY', recipe:'restore-final-lf-after-closure',
    base:pinned.base, head:pinned.head, path:patch.path,
    beforeSha256:digest(patch.before), afterSha256:digest(patch.after)};
}
