const stable = ['icon-180.png','icon-192.png','icon-512.png','manifest.webmanifest','sw.js','index.html'];
const asset = /^assets\/index-[A-Za-z0-9_-]{8}\.(?:css|js)$/;
const sha = /^[a-f0-9]{64}$/;
const revision = /^[a-f0-9]{40}$/;
const token = value => typeof value === 'string' && /^[!-~]{1,256}$/.test(value);
const versionId = value => token(value) && value !== 'null';
const must = (value, message) => { if (!value) throw new Error(message); };

function manifestMap(manifest) {
  must(manifest?.schema === 'ipad-static-pwa-v1' && manifest.assurance === 'static-artifact-only' &&
    typeof manifest.revision === 'string' && revision.test(manifest.revision) &&
    Array.isArray(manifest.files) && manifest.files.length === 8, 'Invalid release manifest');
  const out = new Map();
  for (const entry of manifest.files) {
    must(entry && typeof entry.path === 'string' && !out.has(entry.path) &&
      (asset.test(entry.path) || stable.includes(entry.path)) &&
      Number.isSafeInteger(entry.bytes) && entry.bytes > 0 && entry.bytes <= 8 * 1024 * 1024 &&
      typeof entry.sha256 === 'string' && sha.test(entry.sha256), 'Invalid object entry');
    out.set(entry.path, entry);
  }
  const keys = [...out.keys()].filter(key => asset.test(key));
  must(stable.every(k => out.has(k)) && keys.length === 2 &&
    keys.filter(key => key.endsWith('.js')).length === 1, 'Incomplete release manifest');
  return out;
}

function metadata(key) {
  const types = {js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',
    html:'text/html; charset=utf-8',webmanifest:'application/manifest+json',png:'image/png'};
  return {contentType:types[key.split('.').at(-1)], cacheControl:asset.test(key)
    ? 'public, max-age=31536000, immutable' : 'no-cache, max-age=0, must-revalidate'};
}

function matches(observation, entry) {
  const headers = metadata(entry.path);
  return observation && versionId(observation.version) && observation.sha256 === entry.sha256 &&
    observation.bytes === entry.bytes && observation.contentType === headers.contentType &&
    observation.cacheControl === headers.cacheControl;
}

function snapshot(rows, before, after) {
  must(Array.isArray(rows), 'Missing scoped snapshot');
  const observed = new Map();
  for (const row of rows) {
    must(row && (before.has(row.key) || after.has(row.key)) && !observed.has(row.key) && versionId(row.version),
      'Invalid or unscoped observation');
    observed.set(row.key, row);
  }
  return observed;
}

function put(entry, expect, fence, phase, fromRevision) {
  const {path:key, sha256, bytes} = entry;
  return {op:'put',key,sha256,bytes,...metadata(key),expect,fence,phase,fromRevision};
}

// Pure planning only. No provider adapter or production verifier is supplied.
export function planRelease({previous,next,observed,evidence,fence,certify}) {
  must(previous, 'First release requires independently gated owner rollout');
  const before = manifestMap(previous), after = manifestMap(next);
  must(previous.revision !== next.revision, 'Need distinct planned releases');
  const kinds = ['createIfAbsent','compareAndSwapVersion','fencedMutation','quiescentRead',
    'intermediateCompatibility','knownGoodReplayBytes','verifiedCandidateBytes'];
  must(token(fence) && kinds.every(kind => token(evidence?.[kind])) &&
    typeof certify === 'function' && certify({evidence,fence,previous,next}) === true,
    'Provider or release evidence missing');
  const seen = snapshot(observed,before,after);
  for (const [key,entry] of before) must(matches(seen.get(key),entry), 'Previous release drift');
  const steps = [];
  for (const key of [...after.keys()].filter(key => asset.test(key)).sort()) {
    const entry = after.get(key), remote = seen.get(key);
    must(!remote || matches(remote,entry), 'Immutable asset collision');
    if (!remote) steps.push(put(entry,{absent:true},fence,'immutable',next.revision));
  }
  for (const key of stable) {
    const old = before.get(key), entry = after.get(key), remote = seen.get(key);
    if (entry.sha256 !== old.sha256 || entry.bytes !== old.bytes) {
      steps.push(put(entry,{version:remote.version,sha256:remote.sha256},fence,'mutable',next.revision));
    }
  }
  return {baseRevision:previous.revision,nextRevision:next.revision,steps};
}

export function planRollback({previous,next,beforePublish,current,receipts,evidence,fence,certify}) {
  const plan = planRelease({previous,next,observed:beforePublish,evidence,fence,certify});
  const old = manifestMap(previous), after = manifestMap(next);
  const before = snapshot(beforePublish,old,after), remote = snapshot(current,old,after);
  must(Array.isArray(receipts) && receipts.length <= plan.steps.length, 'Invalid rollback evidence');
  const applied = new Map();
  for (const [i,receipt] of receipts.entries()) {
    const step = plan.steps[i];
    must(receipt?.key === step.key && receipt.fence === fence && versionId(receipt.version) &&
      receipt.version !== step.expect.version && receipt.sha256 === step.sha256, 'Unreconciled rollout receipt');
    applied.set(step.key,receipt);
  }
  for (const [key,entry] of old) {
    const receipt = applied.get(key), seen = remote.get(key);
    must(matches(seen,receipt ? after.get(key) : entry) &&
      seen.version === (receipt?.version ?? before.get(key).version), 'Rollback blocked by unknown or newer version');
  }
  for (const [key,entry] of after) {
    if (old.has(key)) continue;
    const version = applied.get(key)?.version ?? before.get(key)?.version, seen = remote.get(key);
    must(version ? matches(seen,entry) && seen.version === version : !seen, 'Unreconciled immutable object');
  }
  return {restoreRevision:previous.revision,steps:stable.filter(key => applied.has(key)).map(key => {
    const record = applied.get(key);
    return put(old.get(key),{version:record.version,sha256:record.sha256},fence,'restore',previous.revision);
  })};
}

// Verify the result of a rollback using an independent scoped read-back.
// This is not a write adapter or an HTTPS/budget attestation.
export function verifyRollbackReadback({postRestore, restoreReceipts, ...input}) {
  const plan = planRollback(input);
  const {previous,next,beforePublish,current,fence} = input;
  const old = manifestMap(previous), after = manifestMap(next);
  const initial = snapshot(beforePublish,old,after), partial = snapshot(current,old,after);
  const readback = snapshot(postRestore,old,after);
  must(Array.isArray(restoreReceipts) && restoreReceipts.length === plan.steps.length,
    'Missing restore receipts');
  const versions = new Map();
  for (const [i,step] of plan.steps.entries()) {
    const receipt = restoreReceipts[i];
    must(receipt?.key === step.key && receipt.fence === fence && versionId(receipt.version) &&
      receipt.version !== initial.get(step.key).version && receipt.version !== step.expect.version &&
      receipt.sha256 === step.sha256, 'Unreconciled restore receipt');
    versions.set(step.key,receipt.version);
  }
  for (const [key,entry] of old) {
    const seen = readback.get(key);
    must(matches(seen,entry) && seen.version === (versions.get(key) ?? partial.get(key).version),
      'Restored release does not match exact prior bytes and expected version');
  }
  for (const [key,entry] of after) {
    if (old.has(key)) continue;
    const retained = partial.get(key), seen = readback.get(key);
    must(retained ? matches(seen,entry) && seen.version === retained.version : !seen,
      'Immutable object changed during rollback');
  }
  return {restoredRevision:plan.restoreRevision, immutableObjectsRetained:true};
}
