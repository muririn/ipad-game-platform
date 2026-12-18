import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';

const id = 'station-synthetic-v1';
const fixtures = Object.freeze({
  input: 'synthetic station input\n',
  'portrait-neutral': 'synthetic neutral portrait\n',
  'portrait-warm': 'synthetic warm portrait\n',
  'portrait-worried': 'synthetic worried portrait\n',
  'intermediate-1': 'synthetic first stage\n',
  'intermediate-2': 'synthetic second stage\n',
  final: 'synthetic final output\n',
  csp: 'synthetic CSP fixture\n',
});
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const expected = Object.freeze(Object.fromEntries(Object.entries(fixtures).map(([stage, bytes]) => [stage, sha(bytes)])));
export const syntheticProfileId = id;

// Test-only. Validates caller-supplied bytes in memory, never opens or writes files.
export function verifyCandidate({ requested, profile, artifacts } = {}) {
  if (requested !== id || profile !== requested) throw new Error('Unexpected candidate profile');
  if (!(artifacts instanceof Map) || artifacts.size !== Object.keys(expected).length) throw new Error('Incomplete or extra candidate artifacts');
  for (const [stage, digest] of Object.entries(expected)) {
    const bytes = artifacts.get(stage);
    if (!Buffer.isBuffer(bytes)) throw new Error(`Missing candidate artifact: ${stage}`);
    if (sha(bytes) !== digest) throw new Error(`Digest mismatch: ${stage}`);
  }
  return { verified: true, profile };
}
