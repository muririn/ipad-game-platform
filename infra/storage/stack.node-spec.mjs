import test from 'node:test';
import assert from 'node:assert/strict';
import {App} from 'aws-cdk-lib';
import {Template, Match} from 'aws-cdk-lib/assertions';
import {makeStack} from './app.mjs';
const stack = makeStack(new App());
const template = Template.fromStack(stack);

test('Tokyo static origin is private, retained, and HTTPS only', () => {
  assert.equal(stack.region, 'ap-northeast-1');
  template.hasResource('AWS::S3::Bucket', {
    DeletionPolicy:'Retain',UpdateReplacePolicy:'Retain',
    Properties:{PublicAccessBlockConfiguration:{BlockPublicAcls:true,BlockPublicPolicy:true,IgnorePublicAcls:true,RestrictPublicBuckets:true},VersioningConfiguration:{Status:'Enabled'},LifecycleConfiguration:{Rules:[{Id:'ExpirePreviouslyServedArtifactVersions',Status:'Enabled',NoncurrentVersionExpiration:{NoncurrentDays:30},AbortIncompleteMultipartUpload:{DaysAfterInitiation:7}}]}},
  });
  template.hasResourceProperties('AWS::CloudFront::OriginAccessControl',{OriginAccessControlConfig:{OriginAccessControlOriginType:'s3',SigningBehavior:'always',SigningProtocol:'sigv4'}});
  template.hasResourceProperties('AWS::CloudFront::Distribution',{DistributionConfig:{DefaultCacheBehavior:{ViewerProtocolPolicy:'redirect-to-https'},Origins:Match.arrayWith([Match.objectLike({OriginAccessControlId:Match.anyValue()})])}});
  const resources=template.toJSON().Resources;
  const [distribution] = Object.entries(resources).find(([,v])=>v.Type==='AWS::CloudFront::Distribution');
  const [policy] = Object.values(resources).filter(x=>x.Type==='AWS::S3::BucketPolicy');
  const allow=policy.Properties.PolicyDocument.Statement.filter(x=>x.Effect==='Allow');
  assert.equal(allow.length,1);
  assert.equal(allow[0].Principal.Service,'cloudfront.amazonaws.com');
  assert.equal(allow[0].Action,'s3:GetObject');
  assert.match(JSON.stringify(allow[0].Condition.StringEquals['AWS:SourceArn']),new RegExp(distribution));
});

test('data has capacity ceilings and is retained and protected', () => {
  template.hasResource('AWS::DynamoDB::Table',{
    DeletionPolicy:'Retain',UpdateReplacePolicy:'Retain',
    Properties:{BillingMode:'PAY_PER_REQUEST',DeletionProtectionEnabled:true,OnDemandThroughput:{MaxReadRequestUnits:100,MaxWriteRequestUnits:100},PointInTimeRecoverySpecification:{PointInTimeRecoveryEnabled:true}},
  });
});
test('preflight cannot create runtimes, IAM, redundancy, or network', () => {
  const allow=new Set(['AWS::S3::Bucket','AWS::S3::BucketPolicy','AWS::CloudFront::Distribution','AWS::CloudFront::OriginAccessControl','AWS::DynamoDB::Table','AWS::CDK::Metadata']);
  for(const item of Object.values(template.toJSON().Resources)) assert.ok(allow.has(item.Type), item.Type);
});
