import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {App} from 'aws-cdk-lib';
import {makeStack} from './app.mjs';
import {buildFirstStorageArtifact,verifyFreshStorage,writeFirstStorageArtifact} from './first-release.mjs';

test('same committed input produces identical bytes and an exact offline attestation',()=>{
  const first=buildFirstStorageArtifact(), second=buildFirstStorageArtifact();
  assert.deepEqual(first,second);
  assert.equal(first.manifest.templateSha256,createHash('sha256').update(first.bytes).digest('hex'));
  assert.equal(first.manifest.awsExecuted,false);
  assert.equal(first.manifest.ingress,'held');
  const template=JSON.parse(first.bytes);
  assert.equal(template.Resources.Cdn9963B1AD.Properties.DistributionConfig.Enabled,false);
  assert.equal(template.Outputs.ReleaseUrl,undefined);
  assert.ok(template.Outputs.HeldDistributionHostname);
});

test('rejects changed destination, extra service, missing cost tags or cost/protection drift',()=>{
  const {bytes,manifest}=buildFirstStorageArtifact();
  assert.throws(()=>verifyFreshStorage(JSON.parse(bytes),{...manifest,region:'ap-southeast-2'}));
  for (const alter of [
    r=>{r.Added={Type:'AWS::Lambda::Function'};},
    r=>{r.Data.Properties.Tags=[];},
    r=>{r.Data.Properties.GlobalSecondaryIndexes[0].OnDemandThroughput.MaxReadRequestUnits=21;},
    r=>{r.Web3C8945DB.Properties.PublicAccessBlockConfiguration.BlockPublicPolicy=false;},
    r=>{r.Cdn9963B1AD.Properties.DistributionConfig.Enabled=true;},
    r=>{r.Cdn9963B1AD.Properties.DistributionConfig.WebACLId='additional-service';},
  ]) {
    const template=JSON.parse(bytes);
    alter(template.Resources);
    assert.throws(()=>verifyFreshStorage(template,manifest),/Unexpected first storage release scope/);
  }
});

test('held phase rejects legacy, API, callback, and runtime artifact options',()=>{
  for (const opts of [{}, {freshProject:true,apiRegionalHost:'abcdefghij.execute-api.ap-northeast-1.amazonaws.com'},
    {freshProject:true,callbackGuardOnly:true}, {freshProject:true,includeRuntimeArtifacts:true}]) {
    assert.throws(()=>makeStack(new App(),{...opts,holdFirstIngress:true}),/Held ingress is limited/);
  }
});

test('writes only into a new directory and refuses overwriting existing artifact bytes',()=>{
  const temp=mkdtempSync(join(tmpdir(),'ipad-storage-output-'));
  try {
    const dir=join(temp,'new'), m=writeFirstStorageArtifact(dir);
    const before=readFileSync(join(dir,m.templateFile));
    assert.throws(()=>writeFirstStorageArtifact(dir),{code:'EEXIST'});
    assert.deepEqual(readFileSync(join(dir,m.templateFile)),before);
  } finally {rmSync(temp,{recursive:true,force:true});}
});
