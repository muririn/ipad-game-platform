import { Buffer } from 'node:buffer';
import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyCandidate, syntheticProfileId as id } from './profile.mjs';

const examples = new Map([
  ['input', 'synthetic station input\n'],
  ['portrait-neutral', 'synthetic neutral portrait\n'],
  ['portrait-warm', 'synthetic warm portrait\n'],
  ['portrait-worried', 'synthetic worried portrait\n'],
  ['intermediate-1', 'synthetic first stage\n'],
  ['intermediate-2', 'synthetic second stage\n'],
  ['final', 'synthetic final output\n'],
  ['csp', 'synthetic CSP fixture\n'],
]);
const args = () => ({ requested: id, profile: id, artifacts: new Map([...examples].map(([k, v]) => [k, Buffer.from(v)])) });
test('checks synthetic bytes and returns metadata only, never output bytes', () => {
  const input = args();
  assert.deepEqual(verifyCandidate(input), { verified: true, profile: id });
  assert.deepEqual([...input.artifacts].map(([k,v]) => [k,v.toString()]), [...examples]);
});
test('no default, production, unknown or cross-profile fallback', () => {
  for (const mismatches of [{ requested: undefined }, { profile: 'station-v1' }, { requested: 'station-x', profile: 'station-x' }]) {
    assert.throws(() => verifyCandidate({ ...args(), ...mismatches }), /Unexpected candidate profile/);
  }
});
for (const stage of examples.keys()) {
  test(`${stage}: absent, renamed or changed bytes fail closed`, () => {
    const input = args();
    const original = input.artifacts.get(stage);
    input.artifacts.delete(stage);
    assert.throws(() => verifyCandidate(input), /Incomplete/);
    input.artifacts.set(`${stage}.extra`, original);
    assert.throws(() => verifyCandidate(input), new RegExp(`Missing candidate artifact: ${stage}`));
    input.artifacts.delete(`${stage}.extra`);
    input.artifacts.set(stage, Buffer.concat([original, Buffer.from('x')]));
    assert.throws(() => verifyCandidate(input), new RegExp(`Digest mismatch: ${stage}`));
  });
}
