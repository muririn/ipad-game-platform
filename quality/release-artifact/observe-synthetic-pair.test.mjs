import { Buffer } from 'node:buffer';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp,mkdir,mkdtemp,rm,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { inventory } from './artifact.mjs';
import { observeSyntheticReleasePair } from './observe-synthetic-pair.mjs';

const revision='a'.repeat(40);
const context={repositoryId:1499292716,workflowId:456588732,revision,checkout:revision,
  run:1,attempt:1,event:'push',ref:'refs/heads/main',private:true};

async function fixture(fn) {
  const root=await mkdtemp(join(tmpdir(),'synthetic-pair-'));
  try {
    const source=join(root,'source'),dist=join(root,'dist'),stage=join(root,'stage'),runtime=join(root,'runtime');
    await Promise.all([mkdir(join(source,'public'),{recursive:true}),mkdir(join(dist,'assets'),{recursive:true}),mkdir(runtime)]);
    const html='<html><head><link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/icon-180.png"></head><body><div id="root"></div>';
    await Promise.all([
      writeFile(join(source,'index.html'),html+'<script type="module" src="/src/main.tsx"></script></body></html>'),
      writeFile(join(dist,'index.html'),html+'<script type="module" crossorigin src="/assets/index-12345678.js"></script><link rel="stylesheet" crossorigin href="/assets/index-12345678.css"></body></html>'),
      writeFile(join(dist,'assets','index-12345678.js'),'export const fixture=1;'),
      writeFile(join(dist,'assets','index-12345678.css'),'body{}'),
    ]);
    for(const name of ['sw.js','manifest.webmanifest','icon-180.png','icon-192.png','icon-512.png']) {
      await writeFile(join(source,'public',name),name);
      await writeFile(join(dist,name),name);
    }
    await cp(dist,stage,{recursive:true});
    await writeFile(join(stage,'artifact-manifest.json'),JSON.stringify(await inventory(dist,source,revision),null,2)+'\n');
    // Valid empty ZIP. These tests verify readback and binding; existing package CI validates ZIP internals.
    const zip=Buffer.alloc(22);
    zip.writeUInt32LE(0x06054b50);
    await writeFile(join(runtime,'lambda.zip'),zip);
    await writeFile(join(runtime,'manifest.json'),JSON.stringify({zip:{name:'lambda.zip',bytes:zip.length,sha256:createHash('sha256').update(zip).digest('hex')}}));
    await writeFile(join(runtime,'source-sha.txt'),revision+'\n');
    await fn({source,dist,stage,runtime});
  } finally { await rm(root,{recursive:true,force:true}); }
}

test('reads the concrete staged files, verified inventory and ZIP bytes into a synthetic receipt only',()=>fixture(async files=>{
  const r=await observeSyntheticReleasePair(context,files);
  assert.equal(r.state,'synthetic-content-bound');
  assert.equal(r.revision,revision);
  assert.equal(r.frontend.fileCount,8);
  assert.equal(r.lambda.innerZipBytes,22);
  assert.equal(r.uploadAttested,false);
  assert.equal(r.deploymentAttested,false);
}));

test('a changed copied frontend asset cannot be paired with a correct Lambda',()=>fixture(async files=>{
  await writeFile(join(files.stage,'assets','index-12345678.js'),'export const fixture=2;');
  assert.deepEqual(await observeSyntheticReleasePair(context,files),{state:'hold',reason:'synthetic_frontend_unverified'});
}));

test('a stale Lambda source line cannot be paired with the correct staged frontend',()=>fixture(async files=>{
  await writeFile(join(files.runtime,'source-sha.txt'),'b'.repeat(40)+'\n');
  assert.deepEqual(await observeSyntheticReleasePair(context,files),{state:'hold',reason:'lambda_content_unverified'});
}));

test('different same-length Lambda ZIP bytes fail the recorded digest check',()=>fixture(async files=>{
  const changed=Buffer.alloc(22,1);
  changed.writeUInt32LE(0x06054b50);
  await writeFile(join(files.runtime,'lambda.zip'),changed);
  assert.deepEqual(await observeSyntheticReleasePair(context,files),{state:'hold',reason:'lambda_content_unverified'});
}));
