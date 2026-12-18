import assert from 'node:assert/strict';
import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {URL} from 'node:url';
import {test} from 'vitest';
import {inventory} from './artifact.mjs';
import {makeSyntheticReleasePairReceipt} from './release-pair-receipt.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const encodeManifest=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
const script='assets/index-12345678.js';
const style='assets/index-12345678.css';
const publicFiles=['manifest.webmanifest','sw.js','icon-180.png','icon-192.png','icon-512.png'];
// Synthetic identity independent of the checked-out app or any Actions run.
const revision='a'.repeat(40);
const context={repositoryId:1499292716,workflowId:456588732,revision,checkout:revision,
 run:101,attempt:1,event:'push',ref:'refs/heads/main',private:true};
const bind=c=>({repositoryId:c.repositoryId,workflowId:c.workflowId,revision:c.revision,run:c.run,attempt:c.attempt});
const hold=reason=>({state:'hold',reason});

async function fixture(t){
 const home=await mkdtemp(join(tmpdir(),'synthetic-pair-'));
 t.onTestFinished(()=>rm(home,{recursive:true,force:true}));
 const dist=join(home,'dist'),source=join(home,'source');
 await mkdir(join(dist,'assets'),{recursive:true});
 await mkdir(join(source,'public'),{recursive:true});
 // Minimal static fixture follows the exact main HTML scaffold; generated
 // assets resemble build output but are not production or executable Lambda.
 const html=await readFile(new URL('../../index.html',import.meta.url),'utf8');
 await writeFile(join(source,'index.html'),html);
 await writeFile(join(dist,'index.html'),html.replace('<script type="module" src="/src/main.tsx"></script>',
  '<script type="module" crossorigin src="/'+script+'"></script>\n<link rel="stylesheet" crossorigin href="/'+style+'">'));
 await writeFile(join(dist,script),'globalThis.opaqueFixture = 1;\n');
 await writeFile(join(dist,style),'main { color: black; }\n');
 for(const name of publicFiles){
  const bytes=Buffer.from('synthetic-public-'+name+'\n');
  await writeFile(join(source,'public',name),bytes);
  await writeFile(join(dist,name),bytes);
 }
 const frontendManifest=encodeManifest(await inventory(dist,source,revision));
 // Opaque test input simulating locally generated Lambda package bytes;
 // no ZIP is created, fetched, extracted or executed.
 const lambda=Buffer.from('local opaque Lambda content fixture\n');
 const pins=Object.freeze({frontendManifest:sha(frontendManifest),lambda:sha(lambda)});
 return {dist,source,pins,frontendManifest,frontBinding:bind(context),lambda,
  lambdaBinding:bind(context),sourceShaFile:revision+'\n',
  lambdaManifest:{name:'lambda.zip',bytes:lambda.length,sha256:sha(lambda)}};
}

// Test-side producer of sanitized facts. The independent captured pins
// must not be recomputed from replacement bytes or their supplied manifest.
async function bindLocalSynthetic(f){
 let current;
 try{current=await inventory(f.dist,f.source,revision);}catch{return hold('frontend_inventory_mismatch');}
 const generated=encodeManifest(current);
 if(!generated.equals(f.frontendManifest)||sha(generated)!==f.pins.frontendManifest)
  return hold('frontend_pin_mismatch');
 const lambdaHash=sha(f.lambda);
 if(lambdaHash!==f.pins.lambda)return hold('lambda_pin_mismatch');
 return makeSyntheticReleasePairReceipt(context,{
  binding:f.frontBinding,buildProfile:'synthetic-fixture-v1',revision:current.revision,
  fileCount:current.files.length,manifestSha256:sha(generated),stagedBytesMatch:true,
 },{
  binding:f.lambdaBinding,sourceShaFile:f.sourceShaFile,archiveEntryName:f.lambdaManifest.name,
  innerZipBytes:f.lambda.length,manifestZipBytes:f.lambdaManifest.bytes,
  innerZipSha256:lambdaHash,manifestZipSha256:f.lambdaManifest.sha256,
 });
}
test('generated frontend inventory and opaque Lambda bytes produce a non-upload pair receipt',async t=>{
 const f=await fixture(t);
 const receipt=await bindLocalSynthetic(f);
 assert.equal(receipt.state,'synthetic-content-bound');
 assert.equal(receipt.frontend.manifestSha256,f.pins.frontendManifest);
 assert.equal(receipt.lambda.innerZipSha256,f.pins.lambda);
 assert.equal(receipt.uploadAttested,false);assert.equal(receipt.deploymentAttested,false);
});
test('frontend byte substitution fails even with regenerated matching manifest',async t=>{
 const f=await fixture(t);
 await writeFile(join(f.dist,script),'globalThis.opaqueFixture = 2;\n');
 assert.deepEqual(await bindLocalSynthetic(f),hold('frontend_pin_mismatch'));
 f.frontendManifest=encodeManifest(await inventory(f.dist,f.source,revision));
 assert.deepEqual(await bindLocalSynthetic(f),hold('frontend_pin_mismatch'));
});
test('a public file not equal to checked source never reaches receipt',async t=>{
 const f=await fixture(t);
 await writeFile(join(f.dist,'sw.js'),'different version\n');
 assert.deepEqual(await bindLocalSynthetic(f),hold('frontend_inventory_mismatch'));
});
test('Lambda substitution is refused with either the original or rewritten manifest',async t=>{
 const f=await fixture(t);
 f.lambda=Buffer.from(f.lambda);f.lambda[0]^=1;
 assert.deepEqual(await bindLocalSynthetic(f),hold('lambda_pin_mismatch'));
 f.lambdaManifest={name:'lambda.zip',bytes:f.lambda.length,sha256:sha(f.lambda)};
 assert.deepEqual(await bindLocalSynthetic(f),hold('lambda_pin_mismatch'));
});
test('matching file bytes cannot bind wrong revision or attempt',async t=>{
 const f=await fixture(t);
 f.sourceShaFile='d'.repeat(40)+'\n';
 assert.deepEqual(await bindLocalSynthetic(f),hold('lambda_content_unverified'));
 f.sourceShaFile=revision+'\n';f.frontBinding={...f.frontBinding,attempt:2};
 assert.deepEqual(await bindLocalSynthetic(f),hold('synthetic_frontend_unverified'));
});
