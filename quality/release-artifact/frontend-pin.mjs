import {createHash} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {inventory} from './artifact.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const canonical = value => JSON.stringify(value, null, 2) + '\n';
const int = v => Number.isSafeInteger(v) && v > 0;
const sha1 = /^[a-f0-9]{40}$/;
const sha256 = /^[a-f0-9]{64}$/;
const assert = (result, message) => { if (!result) throw new Error(message); };

export async function verifyFrontendPin({
  pin, trusted, run, artifact, liveRevision, archiveDigest, dist, source,
  claimedManifest, rebuiltDist, now
}) {
  assert(typeof pin.revision === "string" && sha1.test(pin.revision) && pin.revision === liveRevision &&
    int(pin.runId) && int(pin.attempt) && int(pin.artifactId) &&
    typeof pin.archiveSha256 === "string" && sha256.test(pin.archiveSha256) &&
    typeof pin.manifestSha256 === "string" && sha256.test(pin.manifestSha256), 'Invalid or stale pin');
  assert(int(trusted.repositoryId) && int(trusted.workflowId) &&
    run.repository?.id === trusted.repositoryId && run.head_repository?.id === trusted.repositoryId &&
    run.workflow_id === trusted.workflowId && run.id === pin.runId && run.run_attempt === pin.attempt &&
    run.event === 'push' && run.status === 'completed' && run.conclusion === 'success' &&
    run.head_branch === 'main' && run.head_sha === pin.revision, 'Untrusted Verify run');
  const expires = Date.parse(artifact.expires_at);
  assert(Number.isFinite(now) && Number.isFinite(expires) && expires > now &&
    artifact.expired === false && artifact.id === pin.artifactId &&
    artifact.name === `ipad-pwa-candidate-${pin.revision}-${pin.attempt}` &&
    artifact.workflow_run?.id === pin.runId &&
    artifact.workflow_run.repository_id === trusted.repositoryId &&
    artifact.workflow_run.head_repository_id === trusted.repositoryId &&
    artifact.workflow_run.head_branch === 'main' &&
    artifact.workflow_run.head_sha === pin.revision &&
    artifact.digest === `sha256:${pin.archiveSha256}` &&
    archiveDigest === pin.archiveSha256, 'Untrusted or expired archive');
  assert(typeof claimedManifest === "string" && Buffer.byteLength(claimedManifest) <= 8192, "Invalid manifest bytes");
  const expected = claimedManifest;
  const actual = canonical(await inventory(dist, source, pin.revision));
  const rebuilt = canonical(await inventory(rebuiltDist, source, pin.revision));
  assert(hash(expected) === pin.manifestSha256 && actual === expected &&
    actual === rebuilt, 'Manifest or independently rebuilt bytes mismatch');
  return {revision:pin.revision, files:8, manifestSha256:pin.manifestSha256,
    assurance:'held-static-candidate-only'};
}
