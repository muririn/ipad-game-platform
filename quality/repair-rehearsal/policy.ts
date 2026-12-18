/** Offline only. No adapters, callbacks, repository input, side effects or deployment. */
const MAX_ATTEMPTS = 3;
const commits = /^[a-f0-9]{40}$/;
const checks = ['lint', 'types', 'unit', 'build', 'replayCompatibility'] as const;
const areas = {
  gameUi: ['src/Breakout.tsx', 'src/breakout-clock.ts'],
  gameRules: ['src/breakout-rules.ts', 'src/breakout.test.ts'],
} as const;
type Area = keyof typeof areas;
type Reason = 'scope' | 'ci-scope' | 'ci-unknown' | 'ci' | 'limit';
type Outcome = 'pending' | 'failed' | 'passed';
export type Change = Readonly<{path: string; operation: 'modify' | 'add' | 'delete' | 'rename'}>;
export type Attempt = Readonly<{
  generation: number; base: string; head: string; paths: readonly string[]; outcome: Outcome;
}>;
export type Snapshot = Readonly<{
  schema: 1; issue: number; area: Area; revision: number; attempts: readonly Attempt[];
  handoff: Reason | null;
}>;
type Subject = Readonly<{issue: number; area: Area}>;
type Proposal = Readonly<{
  kind: 'proposal'; subject: Subject; generation: number; base: string; head: string;
  changes: readonly Change[];
  risk: 'none' | 'auth' | 'iam' | 'cost' | 'data-delete' | 'security' | 'unknown';
}>;
type CI = Readonly<{
  kind: 'ci'; subject: Subject; generation: number; base: string; head: string;
  changes: readonly Change[];
  checks: Readonly<Record<(typeof checks)[number], 'pass' | 'fail' | 'unknown'>>;
}>;
type Event = Proposal | CI;
export type Decision = Readonly<{
  status: 'rejected' | 'duplicate' | 'busy' | 'reserved' | 'ci-blocked' | 'eligible-in-rehearsal' | 'human-handoff';
  snapshot: Snapshot;
  // Compare-and-swap against this revision before persisting a new snapshot.
  expectedRevision?: number;
}>;

const isArea = (input: unknown): input is Area => typeof input === 'string' && Object.hasOwn(areas, input);
const isIssue = (input: number) => Number.isSafeInteger(input) && input > 0;
const validCommit = (input: unknown) => typeof input === 'string' && commits.test(input);

function canonicalPaths(area: Area, changes: readonly Change[]): string[] | undefined {
  const permitted: readonly string[] = areas[area];
  if (!Array.isArray(changes) || changes.length === 0 || changes.length > permitted.length) return;
  const paths: string[] = [];
  for (const change of changes) {
    if (!change || change.operation !== 'modify' || !permitted.includes(change.path) || paths.includes(change.path))
      return;
    paths.push(change.path);
  }
  return paths.sort();
}
function same(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((path, i) => path === b[i]);
}
function valid(snapshot: Snapshot): boolean {
  if (!snapshot || snapshot.schema !== 1 || !isIssue(snapshot.issue) || !isArea(snapshot.area) ||
      !Array.isArray(snapshot.attempts) || snapshot.attempts.length > MAX_ATTEMPTS ||
      ![null, 'scope', 'ci-scope', 'ci-unknown', 'ci', 'limit'].includes(snapshot.handoff)) return false;
  let revision = 0;
  const candidateHeads = new Set<string>();
  for (const [i, attempt] of snapshot.attempts.entries()) {
    if (!attempt || attempt.generation !== i + 1 || !validCommit(attempt.base) || !validCommit(attempt.head) ||
        attempt.base === attempt.head || candidateHeads.has(attempt.head) || !Array.isArray(attempt.paths) ||
        !['pending', 'failed', 'passed'].includes(attempt.outcome) ||
        (i < snapshot.attempts.length - 1 && attempt.outcome !== 'failed')) return false;
    const sorted = canonicalPaths(snapshot.area, attempt.paths.map((path: string) => ({path, operation: 'modify'})));
    if (!sorted || !same(sorted, attempt.paths)) return false;
    candidateHeads.add(attempt.head);
    revision += attempt.outcome === 'pending' ? 1 : 2;
  }
  const last = snapshot.attempts.at(-1);
  if ((snapshot.handoff === 'ci' || snapshot.handoff === 'ci-scope' || snapshot.handoff === 'ci-unknown') && last?.outcome !== 'failed') return false;
  if (snapshot.handoff === 'limit' && (last?.outcome !== 'failed' || last.generation !== MAX_ATTEMPTS)) return false;
  if (snapshot.handoff === 'ci' && last?.generation === MAX_ATTEMPTS) return false;
  if (snapshot.handoff !== 'limit' && snapshot.handoff !== 'ci-scope' && snapshot.handoff !== 'ci-unknown' && last?.generation === MAX_ATTEMPTS && last.outcome === 'failed') return false;
  if (snapshot.handoff === 'scope' && last && last.outcome !== 'failed') return false;
  return snapshot.revision === revision + (snapshot.handoff === 'scope' ? 1 : 0);
}

export function initialSnapshot(issue: number, area: Area): Snapshot {
  if (!isIssue(issue) || !isArea(area)) throw new Error('Invalid rehearsal subject');
  return {schema: 1, issue, area, revision: 0, attempts: [], handoff: null};
}

export function createOfflineRehearsal(subject: Subject) {
  // The trusted fixture issuer is private to the local caller. A JSON object from an
  // issue, browser, or another harness cannot be submitted as enrolled evidence.
  const identity = Object.freeze({...subject});
  initialSnapshot(identity.issue, identity.area);
  const issued = new WeakSet<object>();
  function sample(input: Omit<Proposal, 'subject'> | Omit<CI, 'subject'>): Event {
    const output = structuredClone({...input, subject: identity});
    Object.freeze(output.subject);
    for (const change of output.changes) Object.freeze(change);
    Object.freeze(output.changes);
    if (output.kind === 'ci') Object.freeze(output.checks);
    Object.freeze(output);
    issued.add(output);
    return output;
  }
  function decide(snapshot: Snapshot, evidence: unknown): Decision {
    const unchanged = (status: Decision['status']): Decision => ({status, snapshot});
    if (!valid(snapshot) || snapshot.issue !== identity.issue || snapshot.area !== identity.area ||
        !evidence || typeof evidence !== 'object' || !issued.has(evidence)) return unchanged('rejected');
    const event = evidence as Event;
    if (!Number.isSafeInteger(event.generation) || event.generation < 1 ||
        !validCommit(event.base) || !validCommit(event.head) || event.base === event.head) return unchanged('rejected');
    const last = snapshot.attempts.at(-1);
    const next = (status: Decision['status'], attempts: readonly Attempt[], handoff: Reason | null): Decision => ({
      status, expectedRevision: snapshot.revision,
      snapshot: {...snapshot, attempts, handoff, revision: snapshot.revision + 1},
    });
    if (event.kind === 'proposal') {
      const known = snapshot.attempts[event.generation - 1];
      const paths = canonicalPaths(identity.area, event.changes);
      if (known) {
        if (event.risk === 'none' && paths && known.base === event.base && known.head === event.head &&
            same(known.paths, paths)) return unchanged('duplicate');
        return unchanged('rejected'); // stale or conflicting proposal (race loser)
      }
      if (snapshot.handoff === 'scope' || snapshot.handoff === 'ci-scope' || snapshot.handoff === 'ci-unknown' || snapshot.handoff === 'limit') return unchanged('human-handoff');
      if (last?.outcome === 'passed') return unchanged('rejected');
      if (last?.outcome === 'pending') return unchanged('busy');
      if (event.generation !== snapshot.attempts.length + 1 ||
          snapshot.attempts.some((attempt) => attempt.head === event.head)) return unchanged('rejected');
      if (event.risk !== 'none' || !paths) return next('human-handoff', snapshot.attempts, 'scope');
      return next('reserved', [...snapshot.attempts, {
        generation: event.generation, base: event.base, head: event.head, paths, outcome: 'pending',
      }], null);
    }
    if (event.kind === 'ci' && last && event.generation === last.generation &&
        event.base === last.base && event.head === last.head) {
      const paths = canonicalPaths(identity.area, event.changes);
      const scopeMatches = !!paths && same(paths, last.paths);
      const unknown = checks.some((check) => !['pass', 'fail'].includes(event.checks?.[check]));
      const passes = scopeMatches &&
        checks.every((check) => event.checks?.[check] === 'pass');
      const outcome = passes ? 'passed' : 'failed';
      if (last.outcome !== 'pending') return unchanged(last.outcome === outcome ? 'duplicate' : 'rejected');
      const attempts: Attempt[] = [...snapshot.attempts.slice(0, -1), {...last, outcome}];
      if (passes) return next('eligible-in-rehearsal', attempts, null);
      if (!scopeMatches) return next('human-handoff', attempts, 'ci-scope');
      if (unknown) return next('human-handoff', attempts, 'ci-unknown');
      if (last.generation === MAX_ATTEMPTS) return next('human-handoff', attempts, 'limit');
      return next('ci-blocked', attempts, 'ci');
    }
    return unchanged('rejected');
  }
  return {sample, decide};
}
