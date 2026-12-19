import { readFileSync } from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const slug = /^[a-z][a-z0-9-]{0,63}$/;
const sha = /^[0-9a-f]{40}$/;
const states = new Set(['local', 'running', 'ci', 'approval', 'launch_uncertain', 'failed', 'done']);
const fail = (message) => { throw new Error(message); };

const progressKinds = new Set(['local-check', 'ci-result', 'artifact', 'merge']);
const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const timestamp = (value) => {
  if (typeof value !== 'string' || !timestampPattern.test(value)) fail('invalid observation timestamp');
  const millis = Date.parse(value);
  if (!Number.isFinite(millis) || new Date(millis).toISOString() !== (value.includes('.') ? value : value.replace(/Z$/, '.000Z'))) {
    fail('invalid observation timestamp');
  }
  return millis;
};

function diagnose(lane, next, byId, inputTime) {
  const observation = lane.observation;
  if (observation === undefined) return undefined;
  if (!observation || typeof observation !== 'object' || Array.isArray(observation)) fail('invalid observation');
  const now = timestamp(inputTime);
  const due = timestamp(observation.recheckAt);
  const waiting = next.startsWith('wait_') || next.startsWith('hold_');
  const waitStart = observation.waitSince === undefined ? undefined : timestamp(observation.waitSince);
  if ((waiting && waitStart === undefined) || (waitStart !== undefined && (waitStart > now || waitStart > due))) {
    fail('invalid wait window');
  }
  const progress = observation.lastProgress;
  if (progress !== null && (!progress || typeof progress !== 'object' ||
      !progressKinds.has(progress.kind) || timestamp(progress.at) > now)) fail('invalid progress observation');

  const scheduledDue = due <= now;
  const [category, check] = {
    done: ['complete', 'none'],
    ready_local: ['ready', 'dispatch_local'],
    ready_local_retry: ['local_failure', 'inspect_local_failure_before_retry'],
    wait_running: [scheduledDue ? 'progress_check_due' : 'work_running', 'inspect_worker_and_latest_artifact'],
    wait_ci: [lane.evidence?.outcome === 'failed' ? 'ci_failed' : 'ci_wait', 'inspect_exact_revision_ci'],
    wait_approval: [lane.evidence?.outcome === 'denied' ? 'approval_denied' : 'approval_wait', 'verify_latest_scoped_owner_decision'],
    wait_dependencies: ['dependency_wait', 'inspect_unfinished_dependencies'],
    hold_launch_uncertain: ['launch_uncertain', 'inspect_existing_launch_do_not_retry'],
    hold_scope_mismatch: ['scope_mismatch', 'compare_action_revision_and_evidence'],
    hold_retry_limit: ['retry_limit', 'collect_failures_for_manual_decision'],
    review_handoff: ['handoff_review', 'revalidate_actual_gate_before_dispatch'],
  }[next];
  const immediate = ['ci_failed', 'approval_denied', 'local_failure', 'scope_mismatch', 'retry_limit'].includes(category);
  return {
    category,
    waitSince: observation.waitSince ?? null,
    lastProgress: progress === null ? null : {at: progress.at, kind: progress.kind},
    recheckAt: observation.recheckAt,
    due: next !== 'done' && (scheduledDue || immediate),
    nextCheck: check,
    ...(next === 'wait_dependencies' ? {blockedBy: lane.dependsOn.filter(id => byId.get(id).state !== 'done')} : {}),
  };
}

export function planQueue(input) {
  if (!Array.isArray(input?.lanes) || input.lanes.length > 100) fail('invalid lanes');
  const byId = new Map();
  for (const lane of input.lanes) {
    if (!lane || typeof lane.id !== 'string' || !slug.test(lane.id) || byId.has(lane.id) ||
        !states.has(lane.state) || !Array.isArray(lane.dependsOn) ||
        lane.dependsOn.some(id => typeof id !== 'string' || !slug.test(id)) ||
        new Set(lane.dependsOn).size !== lane.dependsOn.length ||
        !Number.isInteger(lane.attempts) || lane.attempts < 0 || lane.attempts > 3) fail('invalid lane');
    if (lane.state === 'ci' || lane.state === 'approval') {
      const e = lane.expected;
      if (!e || typeof e.action !== 'string' || !slug.test(e.action) ||
          typeof e.revision !== 'string' || !sha.test(e.revision)) fail('invalid gate scope');
    }
    // Shape-only reference. This does not prove a launcher admitted the request.
    if (lane.state === 'launch_uncertain') {
      const e = lane.launchEvidence;
      if (!e || Object.keys(e).sort().join(',') !== 'observedAt,receipt,revision' ||
          typeof e.revision !== 'string' || !sha.test(e.revision) ||
          typeof e.receipt !== 'string' || !/^[0-9a-f]{64}$/.test(e.receipt) ||
          !lane.observation || timestamp(e.observedAt) > timestamp(input.asOf) ||
          timestamp(lane.observation.waitSince) > timestamp(e.observedAt)) fail('invalid launch uncertainty');
    } else if (lane.launchEvidence !== undefined) fail('unexpected launch evidence');
    byId.set(lane.id, lane);
  }
  const visiting = new Set();
  const seen = new Set();
  function visit(id) {
    if (visiting.has(id)) fail('dependency cycle');
    if (seen.has(id)) return;
    if (!byId.has(id)) fail('unknown dependency');
    visiting.add(id);
    for (const dep of byId.get(id).dependsOn) visit(dep);
    visiting.delete(id);
    seen.add(id);
  }
  for (const id of byId.keys()) visit(id);

  function next(lane) {
    if (lane.state === 'launch_uncertain') return 'hold_launch_uncertain';
    if (lane.state === 'done') return 'done';
    if (lane.state === 'running') return 'wait_running';
    if (lane.attempts === 3) return 'hold_retry_limit';
    if (lane.dependsOn.some(id => byId.get(id).state !== 'done')) return 'wait_dependencies';
    if (lane.state === 'local') return 'ready_local';
    if (lane.state === 'failed') return 'ready_local_retry';
    const { evidence, expected } = lane;
    if (!evidence) return lane.state === 'ci' ? 'wait_ci' : 'wait_approval';
    const outcome = lane.state === 'ci' ? 'passed' : 'approved';
    if (evidence.action !== expected.action || evidence.revision !== expected.revision) return 'hold_scope_mismatch';
    return evidence.outcome === outcome ? 'review_handoff' : lane.state === 'ci' ? 'wait_ci' : 'wait_approval';
  }
  return input.lanes.map(lane => {
    const result = next(lane);
    const diagnostic = diagnose(lane, result, byId, input.asOf);
    return {id: lane.id, next: result, ...(diagnostic ? {diagnostic} : {})};
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) fail('usage: node dev/continuity-queue.mjs <private-queue.json>');
    const plan = planQueue(JSON.parse(readFileSync(process.argv[2], 'utf8')));
    process.stdout.write(JSON.stringify(plan, null, 2) + '\n');
  } catch (e) {
    process.stderr.write('Queue not evaluated: ' + (e instanceof SyntaxError ? 'invalid JSON' : e.message) + '\n');
    process.exitCode = 1;
  }
}
