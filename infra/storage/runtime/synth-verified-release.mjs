// Run only on a trusted checkout matching the verified GitHub pin.
import { Buffer } from 'node:buffer';
import console from 'node:console';
import process from 'node:process';
import { createHash } from 'node:crypto';
import { readFileSync, statSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { URL, fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { makeRuntimeCandidate } from './stack.mjs';

const read = (path, max) => {
  if (statSync(path).size > max) throw new Error('Input too large');
  const bytes = readFileSync(path);
  if (bytes.length > max) throw new Error('Input too large');
  return bytes;
};
let created;
try {
  if (process.argv.length !== 8) throw new Error('Expected protected pin, plan, S3 descriptor, downloaded S3 object, quota evidence, output directory');
  const [pinPath, planPath, objectPath, bytesPath, quotaPath, outdir] = process.argv.slice(2);
  const json = (path) => JSON.parse(read(path, 65536));
  const pin = json(pinPath);
  const plan = json(planPath);
  const object = json(objectPath);
  const code = read(bytesPath, 50 * 1024 * 1024);
  const sha256 = createHash('sha256').update(code).digest('hex');
  const objectKey = 'releases/runtime/sha256/' + sha256 + '/lambda.zip';
  if (!/^[0-9a-f]{40}$/.test(pin.commit) ||
      execFileSync('git', ['rev-parse', 'HEAD'], {encoding:'utf8'}).trim() !== pin.commit) {
    throw new Error('HOLD: checkout differs from the verified commit');
  }
  if (plan.mode !== 'PROTECTED_PLAN_ONLY' || plan.ingress !== 'held' ||
      Object.hasOwn(plan, 'artifact') || pin.lambda_sha256 !== sha256 ||
      object.key !== objectKey || object.checksumSHA256 !== Buffer.from(sha256, 'hex').toString('base64')) {
    throw new Error('HOLD: release digest, S3 descriptor and protected plan must match');
  }
  // Prevent overwriting previously reviewed synth results.
  mkdirSync(outdir, {mode: 0o700});
  created = outdir;
  const app = new App({outdir, analyticsReporting: false, autoSynth: false});
  makeRuntimeCandidate(app, {...plan, artifact:{bucket:object.bucket, objectVersion:object.versionId, sha256}});
  app.synth();
  const quota = fileURLToPath(new URL('../../preflight/lambda_concurrency.py', import.meta.url));
  const capacity = spawnSync('python3', [quota, plan.account, 'held',
    join(outdir, 'IpadGameRuntimeCandidate.template.json'), quotaPath], {encoding:'utf8'});
  if (capacity.status !== 0) {
    if (/^HOLD: [A-Z_]+\r?\n$/.test(capacity.stderr || '')) process.stderr.write(capacity.stderr);
    throw new Error('HOLD: capacity');
  }
  console.log('HELD_IAC_SYNTH_ONLY_NO_DEPLOY');
} catch {
  if (created) rmSync(created, {recursive:true,force:true});
  console.error('HOLD: protected inputs rejected or local synthesis failed');
  process.exitCode = 2;
}
