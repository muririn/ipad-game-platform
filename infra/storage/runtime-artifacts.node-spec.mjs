import {test} from 'node:test';
import assert from 'node:assert/strict';
import {App} from 'aws-cdk-lib';
import {Template} from 'aws-cdk-lib/assertions';
import {makeStack} from './app.mjs';

function synth(options) {
  const stack = makeStack(new App(),{freshProject:true,...options});
  assert.equal(stack.stackName,'ipad-game-app-storage');
  assert.equal(stack.region,'ap-northeast-1');
  return Template.fromStack(stack).toJSON();
}

test('artifact bucket is opt-in and adds only its bucket and TLS policy', () => {
  for (const options of [{},{callbackGuardOnly:true}]) {
    const previous = synth(options);
    const next = synth({...options,includeRuntimeArtifacts:true});
    const extras = Object.entries(next.Resources).filter(([id])=>!(id in previous.Resources));
    assert.deepEqual(extras.map(([,r])=>r.Type).sort(),['AWS::S3::Bucket','AWS::S3::BucketPolicy']);
    const [[bucketId,bucket],[,policy]] = extras.sort(([,a],[,b])=>a.Type.localeCompare(b.Type));
    const p = bucket.Properties;
    assert.deepEqual(p.BucketName,{'Fn::Join':['',['ipad-game-lambda-artifacts-',{Ref:'AWS::AccountId'},'-ap-northeast-1']]});
    assert.equal(p.BucketEncryption.ServerSideEncryptionConfiguration[0].ServerSideEncryptionByDefault.SSEAlgorithm,'AES256');
    assert.deepEqual(Object.values(p.PublicAccessBlockConfiguration),[true,true,true,true]);
    assert.equal(p.VersioningConfiguration.Status,'Enabled');
    assert.equal(p.OwnershipControls.Rules[0].ObjectOwnership,'BucketOwnerEnforced');
    assert.deepEqual(p.Tags,[{Key:'IpadGameBudgetScope',Value:'production'},{Key:'Project',Value:'ipad-game'}]);
    assert.equal(p.LifecycleConfiguration,undefined);
    for (const r of [bucket,policy]) {
      assert.equal(r.DeletionPolicy,'Retain');
      assert.equal(r.UpdateReplacePolicy,'Retain');
    }
    assert.deepEqual(policy.Properties.Bucket,{Ref:bucketId});
    const [tls] = policy.Properties.PolicyDocument.Statement;
    assert.equal(policy.Properties.PolicyDocument.Statement.length,1);
    assert.equal(tls.Effect,'Deny');
    assert.equal(tls.Action,'s3:*');
    assert.deepEqual(tls.Principal,{AWS:'*'});
    assert.deepEqual(tls.Condition,{Bool:{'aws:SecureTransport':'false'}});
    assert.deepEqual(tls.Resource,[{'Fn::GetAtt':[bucketId,'Arn']},
      {'Fn::Join':['',[{'Fn::GetAtt':[bucketId,'Arn']},'/*']]}]);
    for (const [id] of extras) delete next.Resources[id];
    assert.deepEqual(next,previous);
  }
});

test('does not create an artifact bucket on a legacy stack or invalid opt-in', () => {
  assert.throws(()=>makeStack(new App(),{includeRuntimeArtifacts:true}),/named project/);
  assert.throws(()=>synth({includeRuntimeArtifacts:'true'}),/named project/);
});
