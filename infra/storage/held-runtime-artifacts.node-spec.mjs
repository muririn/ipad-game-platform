import process from 'node:process';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath, URL} from 'node:url';
import {App} from 'aws-cdk-lib';
import {makeStack} from './app.mjs';
import {buildFirstStorageArtifact} from './first-release.mjs';

test('held ZIP candidate adds only the private bucket and TLS policy to the exact first release', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ipad-held-zip-test-'));
  try {
    execFileSync(process.execPath, [fileURLToPath(new URL('./synth.mjs', import.meta.url)),
      '--held-runtime-artifacts-candidate'], {cwd:dir});
    const actual = JSON.parse(readFileSync(join(dir, 'cdk.held-runtime-artifacts-candidate.out',
      'IpadGameStorage.template.json'), 'utf8'));
    const first = buildFirstStorageArtifact();
    assert.equal(first.manifest.templateSha256, '7830eff3e744c6409447b9221739982a678c1c7c19f7d5171151127aaf813468');
    const prior = JSON.parse(first.bytes);
    assert.deepEqual(actual.Outputs, prior.Outputs);
    assert.equal(actual.Resources.Cdn9963B1AD.Properties.DistributionConfig.Enabled, false);
    for (const [key, value] of Object.entries(prior.Resources)) assert.deepEqual(actual.Resources[key], value, key);
    const additions = Object.entries(actual.Resources).filter(([id]) => !Object.hasOwn(prior.Resources,id));
    assert.deepEqual(additions.map(([,v]) => v.Type).sort(), ['AWS::S3::Bucket','AWS::S3::BucketPolicy']);
    const [bucketId, bucket] = additions.find(([,v]) => v.Type === 'AWS::S3::Bucket');
    const [, policy] = additions.find(([,v]) => v.Type === 'AWS::S3::BucketPolicy');
    assert.equal(bucket.DeletionPolicy,'Retain');
    assert.equal(bucket.UpdateReplacePolicy,'Retain');
    assert.equal(policy.DeletionPolicy,'Retain');
    assert.equal(policy.UpdateReplacePolicy,'Retain');
    assert.deepEqual(bucket.Properties.PublicAccessBlockConfiguration, {
      BlockPublicAcls:true, BlockPublicPolicy:true, IgnorePublicAcls:true, RestrictPublicBuckets:true,
    });
    assert.equal(bucket.Properties.BucketEncryption.ServerSideEncryptionConfiguration[0]
      .ServerSideEncryptionByDefault.SSEAlgorithm,'AES256');
    assert.equal(bucket.Properties.VersioningConfiguration.Status,'Enabled');
    assert.deepEqual(bucket.Properties.OwnershipControls,{Rules:[{ObjectOwnership:'BucketOwnerEnforced'}]});
    assert.equal(bucket.Properties.LifecycleConfiguration,undefined);
    assert.deepEqual(policy.Properties.Bucket,{Ref:bucketId});
    const [tls] = policy.Properties.PolicyDocument.Statement;
    assert.equal(policy.Properties.PolicyDocument.Statement.length,1);
    assert.equal(tls.Effect,'Deny');
    assert.equal(tls.Action,'s3:*');
    assert.deepEqual(tls.Principal,{AWS:'*'});
    const arn = {'Fn::GetAtt':[bucketId,'Arn']};
    assert.deepEqual(tls.Resource,[arn,{'Fn::Join':['',[arn,'/*']]}]);
    assert.deepEqual(tls.Condition,{Bool:{'aws:SecureTransport':'false'}});
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
});

test('held artifact option cannot be enabled outside standalone held storage', () => {
  for (const opt of [{heldRuntimeArtifacts:true}, {heldRuntimeArtifacts:'true'},
    {freshProject:true,holdFirstIngress:true,heldRuntimeArtifacts:true,callbackGuardOnly:true},
    {freshProject:true,holdFirstIngress:true,heldRuntimeArtifacts:true,includeRuntimeArtifacts:true}]) {
    assert.throws(() => makeStack(new App(),opt), /Held/);
  }
});
