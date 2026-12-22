import { Buffer } from 'node:buffer';
import { LIMITS, parse, uuid } from './incident.ts';
import type { Reconciliation } from './durable.ts';

const WIRE_BYTES = 128;
const ISSUE_TEXT_BYTES = 2048;
const PAGE_LIMIT = 4;
const PAGE_SIZE = 100;

type Pointer = Readonly<{ version: 1; fingerprint: string; generation: number }>;
type AuthenticatedDestination = Readonly<{ repositoryId: number; appId: number; botUserId: number }>;
type DirectoryLine = Readonly<{
  repositoryId: number;
  issueNumber: number;
  appId: number;
  authorId: number;
  pullRequest: boolean;
  body: string;
}>;
export type DirectorySnapshot = Readonly<{
  // Visibility must come from the same repository's current authenticated read,
  // not from the configured expected identity or from an issue row.
  destination: AuthenticatedDestination & Readonly<{ private: true; visibility: 'private' }>;
  // This is the result of direct repository pagination, not GitHub Search.
  // The caller must separately validate continuation, authorization and status.
  exhausted: boolean;
  pages: ReadonlyArray<ReadonlyArray<DirectoryLine>>;
}>;

export function readPointer(json: unknown): Pointer | undefined {
  if (typeof json !== 'string' || json.length > WIRE_BYTES || Buffer.byteLength(json, 'utf8') > WIRE_BYTES) return;
  try {
    const input: unknown = JSON.parse(json);
    if (typeof input !== 'object' || !input || Array.isArray(input)) return;
    const object = input as Record<string, unknown>;
    const { version, fingerprint, generation } = object;
    if (version !== 1 || Object.keys(object).length !== 3 ||
        typeof fingerprint !== 'string' || !Number.isSafeInteger(generation) ||
        Number(generation) < 1 || Number(generation) > LIMITS.aggregate) return;
    const [prefix, code, severity, trailing] = fingerprint.split(':');
    if (prefix !== 'v1' || trailing !== undefined || !parse(JSON.stringify({ code, severity }))) return;
    const pointer = { version: 1 as const, fingerprint, generation: Number(generation) };
    // Require canonical serializer output, also rejecting duplicate JSON keys
    // or extra whitespace that could otherwise hide untrusted fields.
    if (json !== JSON.stringify(pointer)) return;
    return Object.freeze(pointer);
  } catch { return; }
}

export function makePointer(fingerprint: string, generation: number) {
  if (typeof fingerprint !== 'string' || fingerprint.length > WIRE_BYTES ||
      typeof generation !== 'number' || !Number.isSafeInteger(generation)) return;
  const pointer = JSON.stringify({ version: 1, fingerprint, generation });
  return readPointer(pointer) ? pointer : undefined;
}

const validId = (id: number) => Number.isSafeInteger(id) && id > 0;
const never = (): Reconciliation => ({ complete: false, matches: [] });
const marker = (correlation: string) => 'Correlation: ' + correlation;

/**
 * Pure translation of a trusted, read-only repository adapter's snapshot.
 * Fake rows in tests stand in for verified repository metadata. This function
 * cannot obtain authorization, paginate, or reach GitHub itself.
 */
export function matchIssue(
  expected: AuthenticatedDestination,
  correlation: string,
  snapshot: DirectorySnapshot,
): Reconciliation {
  if (!snapshot || !snapshot.destination || !validId(expected.repositoryId) || !validId(expected.appId) || !validId(expected.botUserId) ||
      typeof correlation !== 'string' || correlation.length !== 36 || !uuid.test(correlation) ||
      snapshot.destination.private !== true || snapshot.destination.visibility !== 'private' ||
      expected.repositoryId !== snapshot.destination.repositoryId ||
      expected.appId !== snapshot.destination.appId ||
      expected.botUserId !== snapshot.destination.botUserId ||
      snapshot.exhausted !== true || !Array.isArray(snapshot.pages) ||
      snapshot.pages.length < 1 || snapshot.pages.length > PAGE_LIMIT) return never();
  const matches = new Set<number>();
  const seen = new Set<number>();
  for (const page of snapshot.pages) {
    if (!Array.isArray(page) || page.length > PAGE_SIZE) return never();
    for (const row of page as ReadonlyArray<DirectoryLine>) {
      if (!row || row.repositoryId !== expected.repositoryId || !validId(row.issueNumber) ||
          typeof row.pullRequest !== 'boolean') return never();
      if (seen.has(row.issueNumber)) return never();
      seen.add(row.issueNumber);
      if (row.pullRequest || row.authorId !== expected.botUserId) continue;
      // Bot-authored rows without trustworthy app metadata fail closed.
      if (row.appId !== expected.appId || typeof row.body !== 'string' ||
          row.body.length > ISSUE_TEXT_BYTES || Buffer.byteLength(row.body, 'utf8') > ISSUE_TEXT_BYTES) return never();
      if (row.body.split('\n').includes(marker(correlation))) matches.add(row.issueNumber);
    }
  }
  // More than one verified match is deliberately passed as ambiguous.
  return { complete: true, matches: [...matches].slice(0, 2)
    .map((number) => ({ number, correlation, managed: true })) };
}

/** Private notification example: stable key and fixed text, no recipient supplied by a report. */
export function ownerNotice(correlation: string, type: 'incident' | 'delivery-uncertain' | 'storage-cap') {
  if (typeof correlation !== 'string' || correlation.length !== 36 || !uuid.test(correlation)) return;
  if (type !== 'incident' && type !== 'delivery-uncertain' && type !== 'storage-cap') return;
  const label = type === 'incident' ? 'Application health incident' :
    type === 'delivery-uncertain' ? 'Issue publishing needs a manual check' : 'Health store reached its safe capacity';
  return Object.freeze({
    key: 'v1:' + type + ':' + correlation,
    subject: '[Game platform] ' + label,
    body: label + '. Check the private health dashboard.\n' + marker(correlation),
  });
}
