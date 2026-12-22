import {expect, test} from 'vitest';
import {verifyHttpsReadback} from './https-readback.mjs';

const expected = {url: 'https://deployment.example.test/version.json', commit: 'a'.repeat(40)};
const observation = {
  requestedUrl: expected.url, finalUrl: expected.url,
  status: 200, redirected: false, commit: expected.commit,
};

test('matches the exact direct HTTPS response and expected commit', () => {
  expect(verifyHttpsReadback(expected, observation)).toBe('MATCH');
});

test.each([
  ['missing observation', undefined],
  ['old version', {...observation, commit: 'b'.repeat(40)}],
  ['missing version', {...observation, commit: undefined}],
  ['different request', {...observation, requestedUrl: 'https://other.example.test/version.json'}],
  ['different final host', {...observation, finalUrl: 'https://other.example.test/version.json'}],
  ['different final path', {...observation, finalUrl: 'https://deployment.example.test/other'}],
  ['downgrade to HTTP', {...observation, finalUrl: 'http://deployment.example.test/version.json'}],
  ['redirect returned to same URL', {...observation, redirected: true}],
  ['redirect information missing', {...observation, redirected: undefined}],
  ['non-numeric success', {...observation, status: '200'}],
  ['redirect status', {...observation, status: 302}],
  ['unavailable', {...observation, status: 503}],
])('holds on %s', (_label, readback) => {
  expect(verifyHttpsReadback(expected, readback)).toBe('HOLD');
});

test.each([
  'http://deployment.example.test/version.json',
  'https://user:secret@deployment.example.test/version.json',
  'https://deployment.example.test/version.json?token=synthetic',
  'https://deployment.example.test/version.json?',
  'https://deployment.example.test/version.json#',
  'https://deployment.example.test/version.json#fragment',
  'not an endpoint',
])('holds on an invalid configured endpoint', url => {
  const target = {...expected, url};
  const readback = {...observation, requestedUrl: url, finalUrl: url};
  expect(verifyHttpsReadback(target, readback)).toBe('HOLD');
});

test.each(['short', 'f'.repeat(39) + '\n', 'f'.repeat(40) + '\n'])('holds on a malformed expected revision', commit => {
  expect(verifyHttpsReadback({...expected, commit}, {...observation, commit})).toBe('HOLD');
});
