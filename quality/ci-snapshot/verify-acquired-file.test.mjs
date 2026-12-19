import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
import {expect, test} from 'vitest';
import {verifyAcquiredFile} from './verify-acquired-file.mjs';

const path = 'fixture/a.bin';
const pin = {commit: 'a'.repeat(40), tree: 'b'.repeat(40)};
const setup = () => {
  const data = Buffer.from([0xff, 0, 0x89, 0x80]);
  const sha = createHash('sha1').update('blob 4\0').update(data).digest('hex');
  return {
    path, commit: {sha: pin.commit, tree: {sha: pin.tree}},
    listing: {sha: pin.tree, truncated: false, tree: [{path, type: 'blob', mode: '100644', sha, size: 4}]},
    payload: {sha, encoding: 'base64', content: data.toString('base64')},
  };
};
const verify = (x) => verifyAcquiredFile(pin, x.commit, x.listing, x.path, x.payload);

test('verifies binary Git blob bytes without reading or writing files', () => {
  const x = setup();
  x.payload.content = x.payload.content.slice(0, 4) + '\n' + x.payload.content.slice(4);
  expect(verify(x)).toBe(true);
});
test.each([
  ['wrong commit', (x) => { x.commit.sha = 'c'.repeat(40); }],
  ['wrong tree', (x) => { x.commit.tree.sha = 'c'.repeat(40); }],
  ['incomplete manifest', (x) => { x.listing.truncated = true; }],
  ['duplicate folded path', (x) => { x.listing.tree.push({...x.listing.tree[0], path: 'FIXTURE/A.BIN'}); }],
  ['directory traversal', (x) => { x.path = x.listing.tree[0].path = '../fixture/a.bin'; }],
  ['unsupported mode', (x) => { x.listing.tree[0].mode = '120000'; }],
  ['same-length change', (x) => { x.payload.content = 'AAAAAA=='; }],
  ['noncanonical base64', (x) => { x.payload.content += '!'; }],
  ['unexpected length', (x) => { x.listing.tree[0].size = 3; }],
  ['LFS pointer', (x) => { x.payload.git_lfs_pointer = true; }],
])('rejects %s', (_label, edit) => {
  const x = setup();
  edit(x);
  expect(verify(x)).toBe(false);
});
