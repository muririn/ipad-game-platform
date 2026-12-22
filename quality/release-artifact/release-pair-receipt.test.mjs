import assert from 'node:assert/strict';
import {test} from 'vitest';
import {makeSyntheticReleasePairReceipt as receipt} from './release-pair-receipt.mjs';

const revision='a'.repeat(40),frontSha='b'.repeat(64),zipSha='c'.repeat(64);
function fixture(){
 const b={repositoryId:1499292716,workflowId:456588732,revision,run:50366032438,attempt:1};
 return [
  {...b,checkout:revision,event:'push',ref:'refs/heads/main',private:true},
  {binding:{...b},buildProfile:'synthetic-fixture-v1',revision,fileCount:8,manifestSha256:frontSha,stagedBytesMatch:true},
  {binding:{...b},sourceShaFile:revision+'\n',archiveEntryName:'lambda.zip',
   innerZipBytes:40,manifestZipBytes:40,innerZipSha256:zipSha,manifestZipSha256:zipSha},
 ];
}
test('same-run same-checkout bytes produce a deterministic synthetic receipt, not an upload receipt',()=>{
 const exact=receipt(...fixture());
 assert.deepEqual(exact,{
  state:'synthetic-content-bound',schema:'ipad-game.synthetic-release-pair.v1',repositoryId:1499292716,
  workflowId:456588732,revision,run:50366032438,attempt:1,
  frontend:{logicalName:'ipad-pwa-synthetic-'+revision+'-1',manifestSha256:frontSha,fileCount:8},
  lambda:{logicalName:'ipad-lambda-candidate-'+revision+'-1',innerZipSha256:zipSha,innerZipBytes:40},
  uploadAttested:false,deploymentAttested:false,
 });
 assert.equal(JSON.stringify(receipt(...fixture())),JSON.stringify(exact));
 assert.ok(!JSON.stringify(exact).includes('ipad-pwa-candidate-'));
 assert.ok(!JSON.stringify(exact).includes('archiveSha256'));
});
const cases=[
 ['missing frontend half',x=>x[1]=undefined,'synthetic_frontend_unverified'],
 ['missing Lambda half',x=>x[2]=undefined,'lambda_content_unverified'],
 ['PR source',x=>x[0].event='pull_request','main_verify_context_unverified'],
 ['public repository',x=>x[0].private=false,'main_verify_context_unverified'],
 ['non-main ref',x=>x[0].ref='refs/heads/other','main_verify_context_unverified'],
 ['unexpected checkout',x=>x[0].checkout='f'.repeat(40),'main_verify_context_unverified'],
 ['older frontend attempt',x=>x[1].binding.attempt=2,'synthetic_frontend_unverified'],
 ['frontend from another run',x=>x[1].binding.run++,'synthetic_frontend_unverified'],
 ['wrong frontend revision',x=>x[1].revision='f'.repeat(40),'synthetic_frontend_unverified'],
 ['incomplete frontend inventory',x=>x[1].fileCount=7,'synthetic_frontend_unverified'],
 ['modified staged bytes',x=>x[1].stagedBytesMatch=false,'synthetic_frontend_unverified'],
 ['invalid frontend digest',x=>x[1].manifestSha256='not-a-sha','synthetic_frontend_unverified'],
 ['product profile',x=>x[1].buildProfile='product','synthetic_frontend_unverified'],
 ['production artifact label',x=>x[1].artifactName='ipad-pwa-candidate-'+revision+'-1','synthetic_frontend_unverified'],
 ['fabricated uploaded flag',x=>x[1].uploaded=true,'synthetic_frontend_unverified'],
 ['wrong Lambda source record',x=>x[2].sourceShaFile='f'.repeat(40)+'\n','lambda_content_unverified'],
 ['understated Lambda length',x=>x[2].manifestZipBytes=39,'lambda_content_unverified'],
 ['Lambda inner vs manifest digest',x=>x[2].manifestZipSha256='d'.repeat(64),'lambda_content_unverified'],
 ['Lambda binding from rerun',x=>x[2].binding.attempt=2,'lambda_content_unverified'],
 ['outer digest passed as extra evidence',x=>x[2].archiveSha256=zipSha,'lambda_content_unverified'],
];
for(const [label,change,reason] of cases)test(label,()=>{
 const args=fixture();change(args);
 assert.deepEqual(receipt(...args),{state:'hold',reason});
});
test('exception details in sanitized input access never escape',()=>{
 const args=fixture();
 Object.defineProperty(args[1],'fileCount',{enumerable:true,get(){throw new Error('fixture-secret-raw');}});
 assert.deepEqual(receipt(...args),{state:'hold',reason:'invalid_sanitized_input'});
});

test('same SHA and attempt names can recur; never join artifacts by name alone',()=>{
 const first=fixture(),second=fixture();
 second[0].run++;
 second[1].binding.run=second[0].run;
 second[2].binding.run=second[0].run;
 const a=receipt(...first),b=receipt(...second);
 assert.equal(a.frontend.logicalName,b.frontend.logicalName);
 assert.equal(a.lambda.logicalName,b.lambda.logicalName);
 assert.notEqual(a.run,b.run);
 assert.deepEqual(receipt(second[0],first[1],first[2]),{state:'hold',reason:'synthetic_frontend_unverified'});
 assert.deepEqual(receipt(second[0],second[1],first[2]),{state:'hold',reason:'lambda_content_unverified'});
});
test('a newer attempt tolerates no stale side even under the same authenticated run',()=>{
 const args=fixture();
 args[0].attempt=2;
 assert.deepEqual(receipt(...args),{state:'hold',reason:'synthetic_frontend_unverified'});
 args[1].binding.attempt=2;
 assert.deepEqual(receipt(...args),{state:'hold',reason:'lambda_content_unverified'});
 args[2].binding.attempt=2;
 const current=receipt(...args);
 assert.equal(current.frontend.logicalName,'ipad-pwa-synthetic-'+revision+'-2');
 assert.equal(current.lambda.logicalName,'ipad-lambda-candidate-'+revision+'-2');
 assert.equal(current.uploadAttested,false);
});

test('an agreed all-zero Git revision is never a release version',()=>{
 const args=fixture(), missing='0'.repeat(40);
 args[0].revision=args[0].checkout=missing;
 args[1].revision=args[1].binding.revision=missing;
 args[2].binding.revision=missing;
 args[2].sourceShaFile=missing+'\n';
 assert.deepEqual(receipt(...args),{state:'hold',reason:'main_verify_context_unverified'});
});
