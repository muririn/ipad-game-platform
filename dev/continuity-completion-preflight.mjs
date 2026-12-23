// Pure #544 completion gate. The caller must independently authenticate and
// load the current lease and snapshot; this function never authenticates a payload.
const repository = 'muririn/ipad-game-platform';
const token = x => typeof x === 'string' && /^[a-zA-Z0-9._-]{1,80}$/.test(x);
const integer = x => Number.isSafeInteger(x) && x >= 0;
const hold = reason => ({kind:'hold',reason});
const scope = ['repository','role','assignment','workItem','epoch','revision'];

export function preflightDispatchCompletion({trigger,lease,snapshot,now,maxAge}={}) {
  // A notification may wake the runner, but only reconciliation can assess a candidate.
  if (trigger !== 'scheduled_reconcile') return hold('wake_hint_only');
  if (!lease || lease.repository !== repository || lease.phase !== 'acknowledged'
    || ![lease.role,lease.assignment,lease.workItem].every(token)
    || ![lease.epoch,lease.revision,now,maxAge].every(integer)) return hold('invalid_scope');
  if (!snapshot || snapshot.complete !== true || snapshot.current !== true || !integer(snapshot.version)
    || !scope.every(k=>snapshot[k]===lease[k])) return hold('missing_or_wrong_observation');
  if (!integer(snapshot.asOf) || snapshot.asOf > now || now-snapshot.asOf > maxAge) return hold('stale_observation');
  if (snapshot.terminal !== 'completed' || ![snapshot.accepted,snapshot.started,snapshot.completedAt].every(integer)
    || snapshot.accepted > snapshot.started || snapshot.started > snapshot.completedAt || snapshot.completedAt > snapshot.asOf) return hold('completion_unconfirmed');
  if (snapshot.completionKey !== null) return hold('duplicate_or_unknown_key');
  return Object.freeze({kind:'completion_candidate',expectedRevision:lease.revision,
    expectedObservationVersion:snapshot.version,
    key:['complete',lease.role,lease.workItem,lease.assignment,lease.epoch,lease.revision].join('/')});
}
