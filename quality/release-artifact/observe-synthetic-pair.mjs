import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { lstat, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { inventory, safeFile } from './artifact.mjs';
import { makeSyntheticReleasePairReceipt } from './release-pair-receipt.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const hold = reason => ({state:'hold',reason});
const manifestName='artifact-manifest.json';

export async function observeSyntheticReleasePair(context,{dist,source,stage,runtime}) {
  // Reject out-of-scope contexts before opening files. This does not authenticate them.
  const contextGuard=makeSyntheticReleasePairReceipt(context);
  if (contextGuard.reason!=='synthetic_frontend_unverified') return contextGuard;
  const {revision,repositoryId,workflowId,run,attempt}=context;
  const binding={revision,repositoryId,workflowId,run,attempt};
  let frontend;
  try {
    const evidence=await inventory(dist,source,revision);
    if (!(await lstat(stage)).isDirectory() || !(await lstat(join(stage,'assets'))).isDirectory()) {
      return hold('synthetic_frontend_unverified');
    }
    const rootNames=new Set([manifestName,'assets',...evidence.files.filter(file=>!file.path.includes('/')).map(file=>file.path)]);
    const assetNames=new Set(evidence.files.filter(file=>file.path.startsWith('assets/')).map(file=>file.path.slice(7)));
    const exactNames=(found,expected)=>found.length===expected.size && found.every(name=>expected.has(name));
    if (!exactNames(await readdir(stage),rootNames) || !exactNames(await readdir(join(stage,'assets')),assetNames)) {
      return hold('synthetic_frontend_unverified');
    }
    const manifest=await safeFile(join(stage,manifestName));
    if (!manifest.equals(Buffer.from(JSON.stringify(evidence,null,2)+'\n'))) return hold('synthetic_frontend_unverified');
    for (const file of evidence.files) {
      const bytes=await safeFile(join(stage,file.path));
      if (bytes.length!==file.bytes || digest(bytes)!==file.sha256) return hold('synthetic_frontend_unverified');
    }
    frontend={binding,buildProfile:'synthetic-fixture-v1',revision,fileCount:evidence.files.length,
      manifestSha256:digest(manifest),stagedBytesMatch:true};
  } catch {
    return hold('synthetic_frontend_unverified');
  }
  try {
    if (!(await lstat(runtime)).isDirectory()) return hold('lambda_content_unverified');
    const expected=new Set(['lambda.zip','manifest.json','source-sha.txt']);
    const entries=await readdir(runtime);
    if (entries.length!==expected.size || entries.some(entry=>!expected.has(entry))) return hold('lambda_content_unverified');
    const zip=await safeFile(join(runtime,'lambda.zip'));
    const manifest=JSON.parse((await safeFile(join(runtime,'manifest.json'))).toString('utf8'));
    const sourceShaFile=(await safeFile(join(runtime,'source-sha.txt'))).toString('utf8');
    return makeSyntheticReleasePairReceipt(context,frontend,{
      binding,sourceShaFile,archiveEntryName:manifest.zip?.name,
      innerZipBytes:zip.length,manifestZipBytes:manifest.zip?.bytes,
      innerZipSha256:digest(zip),manifestZipSha256:manifest.zip?.sha256,
    });
  } catch {
    return hold('lambda_content_unverified');
  }
}

async function cli([dist,source,stage,runtime,...extra]) {
  const fail=()=>{process.stderr.write('HOLD: no verified synthetic pair\n');process.exitCode=2;};
  try {
    if (!dist||!source||!stage||!runtime||extra.length) return fail();
    const head=()=>execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
    const revision=head();
    const result=await observeSyntheticReleasePair({
      repositoryId:1499292716,workflowId:456588732,revision,checkout:revision,
      run:1,attempt:1,event:'push',ref:'refs/heads/main',private:true,
    },{dist,source,stage,runtime});
    if (result.state!=='synthetic-content-bound'||head()!==revision) return fail();
    process.stdout.write(JSON.stringify(result)+'\n');
  } catch { fail(); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await cli(process.argv.slice(2));
