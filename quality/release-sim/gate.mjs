import {createHash} from 'node:crypto';

const repo = 'muririn/ipad-game-platform';
const branch = 'refs/heads/main';
const region = 'ap-northeast-1';
const stack = 'ipad-game-app-runtime';
const codeTargets = new Map([['ApiFunction', 'ipad-game-api'], ['TelemetryFunction', 'ipad-game-telemetry']]);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const exact = (record, names) => record !== null && typeof record === 'object' &&
  Object.keys(record).sort().join(' ') === names.split(' ').sort().join(' ');

// Stand-in for authenticated, immutable CI records. Trust must come from outside
// the release input. Never accept a posted manifest as an authority.
export function snapshotEvidence(record, bytes) {
  if (!record || record.repository !== repo || record.ref !== branch ||
    record.event !== 'push' || record.workflow !== 'Verify' ||
    record.conclusion !== 'success' || !Number.isSafeInteger(record.runId) || record.runId < 1 ||
    typeof record.commit !== 'string' || typeof record.sha256 !== 'string' ||
    !/^[0-9a-f]{40}$/.test(record.commit) || !/^[0-9a-f]{64}$/.test(record.sha256) ||
    !ArrayBuffer.isView(bytes) || bytes.byteLength === 0 || digest(bytes) !== record.sha256) {
    throw new Error('INVALID_CI_OR_ARTIFACT');
  }
  return Object.freeze({commit:record.commit, sha256:record.sha256, runId:record.runId});
}

function validatePlan(plan, current, candidate, account) {
  if (!exact(plan, 'account repository ref region stack commit sha256 previousSha256 change') ||
    typeof account !== 'string' || !/^[0-9]{12}$/.test(account) || plan.account !== account ||
    plan.repository !== repo || plan.ref !== branch || plan.region !== region ||
    plan.stack !== stack || plan.commit !== candidate.commit || plan.sha256 !== candidate.sha256 ||
    plan.previousSha256 !== current.sha256 || candidate.sha256 === current.sha256) {
    throw new Error('TARGET_OR_EVIDENCE_MISMATCH');
  }
  const c = plan.change;
  // Strict normalized projection of a single reviewed change. Unknown fields and
  // conditional replacements are refused; a real adapter must reject incomplete
  // or paginated raw change sets before constructing this envelope.
  if (!exact(c, 'action type logicalId physicalId replacement properties') ||
    c.action !== 'Modify' || c.type !== 'AWS::Lambda::Function' ||
    c.replacement !== 'False' || !codeTargets.has(c.logicalId) ||
    c.physicalId !== codeTargets.get(c.logicalId) ||
    !Array.isArray(c.properties) || c.properties.length !== 1 || c.properties[0] !== 'Code') {
    throw new Error('CHANGE_DENIED');
  }
}

// A deterministic, side-effect-free rehearsal. No CLI/SDK, sockets, callbacks,
// resource writes, or data deletion. A timeout is NOT proof of failed mutation.
export function simulate({account, baseline, next, plan, observed}) {
  const trace = ['GATE'];
  const end = state => Object.freeze({state, trace:Object.freeze([...trace, state])});
  let old, candidate;
  try {
    old = snapshotEvidence(baseline.record, baseline.bytes);
    candidate = snapshotEvidence(next.record, next.bytes);
    validatePlan(plan, old, candidate, account);
  } catch (e) {
    return end(['INVALID_CI_OR_ARTIFACT', 'TARGET_OR_EVIDENCE_MISMATCH', 'CHANGE_DENIED'].includes(e.message)
      ? e.message : 'INVALID_INPUT');
  }
  if (observed?.budgetOpen !== true || observed?.exclusiveLease !== true) return end('RELEASE_LOCKED');
  const healthy = (result, pin) => result?.healthy === true &&
    result?.sha256 === pin.sha256 && result?.commit === pin.commit;
  trace.push('BASELINE');
  if (observed.before?.settled !== true || !healthy(observed.before, old)) return end('BASELINE_UNHEALTHY');
  trace.push('PROMOTE_ONCE', 'RECONCILE');
  if (!['accepted', 'timeout', 'rejected'].includes(observed.ack) ||
    observed.after?.settled !== true) return end('HOLD_INDETERMINATE');
  if (healthy(observed.after, old)) return end('UNCHANGED');
  if (observed.after.sha256 !== candidate.sha256 || observed.after.commit !== candidate.commit ||
    observed.ack === 'rejected') return end('HOLD_INDETERMINATE');
  if (healthy(observed.after, candidate)) return end('VERIFIED');
  if (observed.after.healthy !== false) return end('HOLD_INDETERMINATE');
  // Compare-and-swap against candidate before attempting the pinned rollback.
  if (observed.rollbackHead !== candidate.sha256 || observed.leaseStillHeld !== true ||
    observed.rollbackBudgetOpen !== true || digest(baseline.bytes) !== old.sha256) {
    return end('HOLD_ROLLBACK');
  }
  trace.push('RESTORE_PREVIOUS_ONCE', 'VERIFY_RESTORE');
  return end(observed.restored?.settled === true && healthy(observed.restored, old)
    ? 'ROLLED_BACK' : 'HOLD_ROLLBACK');
}
