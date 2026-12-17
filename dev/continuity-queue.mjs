import { readFileSync } from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const slug = /^[a-z][a-z0-9-]{0,63}$/;
const sha = /^[0-9a-f]{40}$/;
const states = new Set(['local', 'running', 'ci', 'approval', 'failed', 'done']);
const fail = (message) => { throw new Error(message); };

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
  return input.lanes.map(lane => ({ id: lane.id, next: next(lane) }));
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
