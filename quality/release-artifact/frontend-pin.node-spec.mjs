import {test} from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,mkdtemp,rm,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {verifyFrontendPin} from './frontend-pin.mjs';
import {inventory} from './artifact.mjs';
test('exact independent authenticated fixture; reject stale, scope, uncertain, expired, and mutated evidence',async()=>{
 const temp=await mkdtemp(join(tmpdir(),'frontend-pin-'));
 try {
 const revision='140566f7a719bfdd3db87848ebf9f1a3bd94093f';
 const source=join(temp,'source'),dist=join(temp,'incoming'),rebuiltDist=join(temp,'rebuilt');
 const page='<link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/icon-180.png"><div id="root"></div>';
 const js='assets/index-12345678.js',css='assets/index-12345678.css';
 await mkdir(join(source,'public'),{recursive:true});
 await writeFile(join(source,'index.html'),page+'<script type="module" src="/src/main.tsx"></script>');
 const publicFiles=['manifest.webmanifest','sw.js','icon-180.png','icon-192.png','icon-512.png'];
 for(const name of publicFiles) await writeFile(join(source,'public',name),'fixture:'+name);
 for(const root of [dist,rebuiltDist]){
   await mkdir(join(root,'assets'),{recursive:true});
   await writeFile(join(root,'index.html'),page+`<script type="module" crossorigin src="/${js}"></script><link rel="stylesheet" crossorigin href="/${css}">`);
   await writeFile(join(root,js),'export{}');
   await writeFile(join(root,css),'body{}');
   for(const name of publicFiles) await writeFile(join(root,name),'fixture:'+name);
 }
 const manifest=JSON.stringify(await inventory(dist,source,revision),null,2)+'\n';
 const claimedManifest=manifest;
 const sha=createHash('sha256').update(manifest).digest('hex');
 const pin={revision,runId:3,attempt:1,artifactId:4,archiveSha256:'a'.repeat(64),manifestSha256:sha};
 const trusted={repositoryId:1,workflowId:2};
 const run={repository:{id:1},head_repository:{id:1},workflow_id:2,id:3,run_attempt:1,event:'push',
 status:'completed',conclusion:'success',head_branch:'main',head_sha:revision};
 const artifact={expires_at:'2026-12-20T00:00:00Z',expired:false,id:4,name:`ipad-pwa-candidate-${revision}-1`,
 workflow_run:{id:3,repository_id:1,head_repository_id:1,head_branch:'main',head_sha:revision},digest:'sha256:'+pin.archiveSha256};
 const evidence={pin,trusted,run,artifact,liveRevision:revision,archiveDigest:pin.archiveSha256,
 dist,source,claimedManifest,rebuiltDist,now:Date.parse('2026-12-18T07:05:00Z')};
 assert.equal((await verifyFrontendPin(evidence)).files,8);
 for (const [variant,reason] of [
  [{liveRevision:'f'.repeat(40)},/stale/],
  [{run:{...run,run_attempt:2}},/Verify/],
  [{run:{...run,event:'pull_request'}},/Verify/],
  [{run:{...run,conclusion:'neutral'}},/Verify/],
  [{run:{...run,head_repository:{id:99}}},/Verify/],
  [{artifact:{...artifact,name:artifact.name+'-stale'}},/archive/],
  [{now:Date.parse(artifact.expires_at)},/expired/],
  [{archiveDigest:'b'.repeat(64)},/archive/],
  [{run:{...run,workflow_id:99}},/Verify/],
  [{now:NaN},/archive/],
  [{claimedManifest:'x'.repeat(8193)},/Invalid manifest bytes/]
 ]) await assert.rejects(verifyFrontendPin({...evidence,...variant}),reason);
 await assert.rejects(verifyFrontendPin({...evidence,claimedManifest: manifest+" "}),/Manifest/);
 await writeFile(join(rebuiltDist,js),'export const changed=1;');
 await assert.rejects(verifyFrontendPin(evidence),/rebuilt/);
 } finally { await rm(temp,{recursive:true,force:true}); }
});
