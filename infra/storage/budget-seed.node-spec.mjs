import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {URL} from 'node:url';
import {App} from 'aws-cdk-lib';
import {Template} from 'aws-cdk-lib/assertions';
import {makeBudgetTagSeed} from './budget-seed.mjs';
import {budgetTagKey,budgetTagValue} from './budget-scope.mjs';

test('empty seed plan uses just a generated-name private bucket and its TLS policy',()=>{
  const candidate = makeBudgetTagSeed(new App({analyticsReporting:false}));
  assert.equal(candidate.stackName,'ipad-game-budget-tag-seed');
  assert.equal(candidate.region,'ap-northeast-1');
  const template = Template.fromStack(candidate).toJSON();
  const values = Object.values(template.Resources);
  assert.deepEqual(values.map(x=>x.Type).sort(),['AWS::S3::Bucket','AWS::S3::BucketPolicy']);
  const storage = values.find(x=>x.Type==='AWS::S3::Bucket');
  const props = storage.Properties;
  assert.deepEqual(Object.keys(props).sort(),['BucketEncryption','OwnershipControls','PublicAccessBlockConfiguration','Tags']);
  assert.deepEqual(Object.values(props.PublicAccessBlockConfiguration),[true,true,true,true]);
  assert.equal(props.Tags.find(x=>x.Key===budgetTagKey).Value,budgetTagValue);
  assert.equal(storage.DeletionPolicy,'Retain');
  assert.equal(template.Outputs,undefined);
  const [tls] = values.find(x=>x.Type==='AWS::S3::BucketPolicy').Properties.PolicyDocument.Statement;
  assert.equal(tls.Effect,'Deny');
  assert.deepEqual(tls.Condition,{Bool:{'aws:SecureTransport':'false'}});
});

test('the cost scope label and the budget guard filter cannot drift',()=>{
  const template = JSON.parse(fs.readFileSync(new URL('../budget/baseline.json',import.meta.url),'utf8'));
  assert.deepEqual(template.Resources.MonthlyBudget.Properties.Budget.CostFilters,
    {TagKeyValue:[`user:${budgetTagKey}$${budgetTagValue}`]});
  const gate = template.Resources.FreezeRuntime.Properties.Code.ZipFile;
  assert.ok(gate.includes(`user:${budgetTagKey}$${budgetTagValue}`));
});
