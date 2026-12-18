import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectUnreservedFixture} from './unreserved-baseline.mjs';

const fixture = () => ({Resources:{
  Runtime:{Type:'AWS::Lambda::Function',Properties:{FunctionName:'ipad-game-platform-live-api'}},
  Alias:{Type:'AWS::Lambda::Alias',Properties:{}},
}});

test('isolated synthetic shape reports fixture only, never approved or stopped',()=>{
  assert.equal(inspectUnreservedFixture(fixture()),'FIXTURE_SHAPE_ONLY_NO_APPLY');
});
test('active held and nominal templates are not the synthetic unreserved fixture',()=>{
  for(const reserved of [0,4]){
    const t=fixture();
    t.Resources.Runtime.Properties.ReservedConcurrentExecutions=reserved;
    assert.equal(inspectUnreservedFixture(t),'HOLD_EXPECTED_UNRESERVED_FIXTURE');
  }
});
test('refuses public routing, extensions, provisioned capacity and other function',()=>{
  for(const type of ['AWS::Lambda::Permission','AWS::Lambda::Url','AWS::ApiGatewayV2::Api','AWS::CloudFormation::Stack','AWS::IAM::Policy']){
    const t=fixture();
    t.Resources.Extra={Type:type};
    assert.equal(inspectUnreservedFixture(t),'HOLD_ENTRYPOINT_OR_PROVISIONED_CAPACITY');
  }
  const p=fixture();p.Resources.Alias.Properties.ProvisionedConcurrencyConfig={ProvisionedConcurrentExecutions:1};
  assert.equal(inspectUnreservedFixture(p),'HOLD_ENTRYPOINT_OR_PROVISIONED_CAPACITY');
  const q=fixture();q.Transform='AWS::Serverless-2016-10-31';
  assert.equal(inspectUnreservedFixture(q),'HOLD_TEMPLATE_SHAPE');
  const r=fixture();r.Resources.Runtime.Properties.FunctionName='different';
  assert.equal(inspectUnreservedFixture(r),'HOLD_EXPECTED_UNRESERVED_FIXTURE');
});
