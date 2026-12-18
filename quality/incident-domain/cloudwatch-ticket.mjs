import { createHash } from 'node:crypto';
import { envelope, parse, uuid } from './incident.ts';
import { matchIssue, readPointer } from './wire.ts';

const NAMESPACE = 'IpadGame/Incident';
const region = 'ap-northeast-1';
const PERIOD_MS = 300_000;
const MAX_BUCKET_COUNT = 30;
const repoPath = 'https://api.github.com/repos/muririn/ipad-game-platform';
const repoId = 1499292716;
const repoName = 'muririn/ipad-game-platform';

export function readAlarmHint(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event) || Object.keys(event).length !== 5 ||
      event.schema !== 'ipad-game.incident-alarm.v1' || typeof event.alarmEventId !== 'string' ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(event.alarmEventId) ||
      typeof event.transitionAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(event.transitionAt) ||
      !Number.isFinite(Date.parse(event.transitionAt)) ||
      typeof event.code !== 'string' || typeof event.severity !== 'string') return;
  const signal = parse(JSON.stringify({code:event.code,severity:event.severity}));
  if (signal) return Object.freeze(signal);
}

function receipt(signal, windowStart, ordinal) {
  // Pseudo-v4-format identifier for the existing store. It never includes a user, log or event ID.
  const h = createHash('sha256').update(JSON.stringify(['cw-sum-v1',signal.code,signal.severity,windowStart,ordinal])).digest('hex');
  return h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-8'+h.slice(17,20)+'-'+h.slice(20,32);
}

// A trusted adapter reads AWS CloudWatch Sum in the fixed region/account/namespace.
// Metrics must be closed and revisited only by bounded project schedule or fresh alarm hint.
// No callback gets raw AWS event data. Claim/issue happens separately, never inside intake.
export async function ingestClosedMetric({alarmHint, scheduledSignal, windowStart, now, metrics, queue}) {
  const signal = alarmHint === undefined
    ? (typeof scheduledSignal?.code === 'string' && typeof scheduledSignal?.severity === 'string' &&
      parse(JSON.stringify({code:scheduledSignal.code,severity:scheduledSignal.severity})))
    : readAlarmHint(alarmHint);
  if (!signal || !Number.isSafeInteger(now) || !Number.isSafeInteger(windowStart) || windowStart < 0 ||
      windowStart % PERIOD_MS !== 0 || now-windowStart < 2*PERIOD_MS || now-windowStart > 6*PERIOD_MS) {
    return {state:'invalid',recorded:0};
  }
  const sum = await metrics.readClosedSum(Object.freeze({
    region,namespace:NAMESPACE,metricName:signal.code+'-'+signal.severity,
    startMs:windowStart,endMs:windowStart+PERIOD_MS,periodSeconds:300,statistic:'Sum',
  }));
  if (!Number.isSafeInteger(sum) || sum < 0) return {state:'unavailable',recorded:0};
  // Larger-than-expected windows require bounded private recovery; never silently undercount.
  if (sum > MAX_BUCKET_COUNT) return {state:'saturated',recorded:0};
  let recorded = 0;
  const body = JSON.stringify(signal);
  for (let i=0;i<sum;i++) {
    const result = await queue.lambda(receipt(signal,windowStart,i),body);
    if (result === 'recorded') recorded++;
    else if (result !== 'duplicate') return {state:'deferred',recorded};
  }
  return {state:'complete',recorded};
}

function render(claim) {
  const p = claim?.payload;
  const pointer = readPointer(JSON.stringify({version:1,fingerprint:p?.fingerprint,generation:claim?.generation}));
  if (!pointer || p.occurrences!==claim.generation || !uuid.test(p.correlationId) ||
      (p.confidence!=='server-observed' && p.confidence!=='client-reported')) return;
  const [,code,severity] = pointer.fingerprint.split(':');
  return envelope(pointer.fingerprint,{correlationId:p.correlationId,signal:{code,severity},
    seen:claim.generation,backendObserved:p.confidence==='server-observed'}).issue;
}

// lookup must return a trustworthy snapshot from the private configured GitHub App.
// Do not use GitHub Search or assume live paginated lists are complete by default.
export async function dispatchPrivateIssue({queue, lookup, expected, request, token, signal}) {
  if (expected?.repositoryId !== repoId || !Number.isSafeInteger(expected.appId) || expected.appId<1 ||
      !Number.isSafeInteger(expected.botUserId) || expected.botUserId<1 ||
      typeof token !== 'string' || !/^[A-Za-z0-9_]{16,512}$/.test(token) || !signal || signal.aborted) return 'held';
  const headers = Object.freeze({Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',
    Authorization:'Bearer '+token});
  const invoke = (url,options) => request(url,{...options,signal,redirect:'error'});
  let claim;
  try {
    claim = await queue.claim();
  } catch {
    // Allocation may have committed without an acknowledgement. The lease expires naturally.
    return 'held';
  }
  if (!claim) return 'idle';
  let linked = false;
  try {
    const issue = render(claim);
    if (!issue) return 'held';
    const response = await invoke(repoPath,{method:'GET',headers});
    if (response.status!==200) return 'held';
    const repo = await response.json();
    if (repo?.id!==repoId || repo.full_name!==repoName || repo.private!==true ||
        repo.visibility!=='private' || repo.archived!==false || repo.disabled!==false) return 'held';
    const reconcile = async () => queue.reconcile(claim,matchIssue(expected,claim.payload.correlationId,await lookup()));
    let status = await reconcile();
    if (status.state==='create-once') {
      // A single POST, even if GitHub or the client times out. The durable store owns the reservation.
      const result = await invoke(repoPath+'/issues',{method:'POST',headers:{...headers,'Content-Type':'application/json'},
        body:JSON.stringify(issue)});
      if (result.status!==201) return 'pending-readback';
      status = await reconcile();
    }
    if (status.state!=='linked') return 'held';
    linked = await queue.acknowledge(claim);
    return linked ? 'linked' : 'pending-readback';
  } catch {
    // Do not expose provider exception content, request token, private body or URL.
    return 'pending-readback';
  } finally {
    if (!linked) {
      try {
        await queue.release(claim);
      } catch {
        // Keep the original sanitized outcome. Lease expiry permits read-back under the
        // same durable reservation; do not retry release or create a second issue here.
      }
    }
  }
}
