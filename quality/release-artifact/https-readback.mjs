import {URL} from 'node:url';

function isCanonicalTarget(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname !== '' &&
      !url.username && !url.password && !url.search && !url.hash &&
      !value.includes('?') && !value.includes('#') && url.href === value;
  } catch {
    return false;
  }
}

function isCommit(value) {
  return typeof value === 'string' && value.length === 40 && /^[0-9a-f]+$/.test(value);
}

// Both arguments come from trusted, separate sources: approved target
// configuration and an independent observer. This comparison neither fetches
// a URL nor verifies the provenance of that observation.
export function verifyHttpsReadback(expected, observation) {
  if (!isCanonicalTarget(expected?.url) || !isCommit(expected?.commit)) return 'HOLD';
  if (observation?.requestedUrl !== expected.url || observation?.finalUrl !== expected.url ||
      observation.status !== 200 || observation.redirected !== false ||
      observation.commit !== expected.commit) return 'HOLD';
  return 'MATCH';
}
