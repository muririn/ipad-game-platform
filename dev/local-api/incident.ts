import { randomUUID } from 'node:crypto';
import { LocalIncidentQueue, LIMITS } from '../../quality/incident-domain/incident.ts';

export const incidentPath = '/api/dev/incidents';
export const incidentBodyLimit = LIMITS.bytes;

// Keep this manual QA adapter stricter than the reusable aggregate: only known
// canonical scenario bodies, no extra or duplicate keys, no untrusted identities.
const allowedBodies = new Set([
  '{"code":"SAVE_CHECK_FAILED","severity":"warning"}',
  '{"code":"RANK_CHECK_FAILED","severity":"error"}',
]);

export function makeLocalIncidentIntake() {
  const queue = new LocalIncidentQueue();
  const summary = () => {
    const pending = queue.pending();
    return {
      groups: pending.length,
      occurrences: pending.reduce((count, entry) => count + entry.occurrences, 0),
    };
  };
  const record = (body: string) => {
    if (!allowedBodies.has(body)) return {status: 400, body: {code: 'INVALID_INCIDENT'}};
    // Each deliberate local QA event gets a server ID. There is no client retry
    // token and no automatic retry; ten separate events share one fingerprint.
    const receipt = queue.browser(randomUUID(), body);
    if (receipt === 'recorded') return {status: 202, body: summary()};
    if (receipt === 'saturated' || receipt === 'throttled') {
      return {status: 429, body: {code: 'INCIDENT_LIMIT'}};
    }
    return {status: 500, body: {code: 'INTERNAL_ERROR'}};
  };
  return {record, summary};
}
