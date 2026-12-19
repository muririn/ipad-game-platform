import { App } from 'aws-cdk-lib';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { makeIngressCandidate } from './ingress-candidate.mjs';
import { makeRuntimeCandidate } from './stack.mjs';

const account = '111111111111';
const handlerArn = 'arn:aws:lambda:ap-northeast-1:111111111111:function:ipad-game-platform-live-api:live';
const auth = {
  handlerArn, clientId: 'fixtureappclientnotaws',
  issuer: 'https://cognito-idp.ap-northeast-1.amazonaws.com/ap-northeast-1_fixture',
};
const ingressFixture = {
  mode:'SYNTH_ONLY', account, handlerArn, clientId:auth.clientId, userPoolId:'ap-northeast-1_fixture',
};
const fixture = {
  mode: 'SYNTH_ONLY', account, ingress: 'held', fixtureNominalCapacity: 4,
  appOrigin: 'https://release.example.invalid', domainPrefix: 'fixture-ipad-auth',
  ownerMode: 'opaque-greenfield', opaquePreflight: 'SYNTHETIC_EMPTY_SCORE_TABLE',
  artifact: {bucket:'ipad-game-lambda-artifacts-111111111111-ap-northeast-1',
    objectVersion:'SynthOnlyFixture', sha256:'c'.repeat(64)},
};

it('puts the initial function and later ingress in disjoint CDK templates', () => {
  const app = new App();
  const runtime = makeRuntimeCandidate(app, fixture);
  const ingress = makeIngressCandidate(app,ingressFixture);
  const synthesized = app.synth();
  const initial = synthesized.getStackArtifact(runtime.artifactId).template;
  const gateway = synthesized.getStackArtifact(ingress.artifactId).template;
  const invariantInitial = [
    'AWS::Cognito::UserPool','AWS::Cognito::UserPoolClient','AWS::Cognito::UserPoolDomain',
    'AWS::Cognito::UserPoolResourceServer','AWS::IAM::Role','AWS::Lambda::Alias',
    'AWS::Lambda::Function','AWS::Lambda::Version','AWS::Logs::LogGroup',
  ];
  const byType = (template,type) => Object.values(template.Resources).filter(x=>x.Type===type);
  assert.deepEqual(Object.values(initial.Resources).map(x=>x.Type).sort(), invariantInitial.sort());
  assert.equal(byType(initial,'AWS::Lambda::Function')[0].Properties.ReservedConcurrentExecutions,4);
  assert.equal(Object.hasOwn(initial.Outputs,'ApiOrigin'),false);
  assert.deepEqual(Object.keys(gateway.Outputs),['ApiOrigin']);
  const fixedCounts = {
    'AWS::ApiGatewayV2::Api':1, 'AWS::ApiGatewayV2::Authorizer':1, 'AWS::ApiGatewayV2::Integration':1,
    'AWS::ApiGatewayV2::Route':6,'AWS::ApiGatewayV2::Stage':1,'AWS::Lambda::Permission':6,
  };
  assert.equal(Object.keys(gateway.Resources).length,16);
  for (const [type,count] of Object.entries(fixedCounts)) assert.equal(byType(gateway,type).length,count,type);
  for (const type of ['AWS::ApiGatewayV2::Api','AWS::ApiGatewayV2::Stage']) {
    assert.deepEqual(byType(gateway,type)[0].Properties.Tags,{IpadGameBudgetScope:'production',Project:'ipad-game'});
  }
  assert.equal(JSON.stringify(gateway).includes('Fn::ImportValue'),false);
  assert.equal(byType(gateway,'AWS::ApiGatewayV2::Integration')[0].Properties.IntegrationUri,handlerArn);
  assert.equal(byType(gateway,'AWS::ApiGatewayV2::Authorizer')[0].Properties.JwtConfiguration.Issuer,auth.issuer);
  for (const {Properties} of byType(gateway,'AWS::Lambda::Permission')) {
    assert.equal(Properties.FunctionName,handlerArn);
    assert.equal(Properties.Action,'lambda:InvokeFunction');
    assert.equal(Properties.Principal,'apigateway.amazonaws.com');
    assert.ok(Properties.SourceArn);
    assert.ok(Properties.SourceAccount);
  }
  for (const {Properties} of byType(gateway,'AWS::ApiGatewayV2::Route')) assert.equal(Properties.AuthorizationType,'JWT');
});

it('cannot form a production plan or connected fixture with nominal flag', () => {
  for (const options of [{mode:'PROTECTED_PLAN_ONLY'}, {ingress:'enabled'}, {fixtureNominalCapacity:5}]) {
    assert.throws(()=>makeRuntimeCandidate(new App(),{...fixture,...options}),/Only the unconnected synth-only initial fixture/);
  }
});

it('rejects other aliases, accounts, unpinned fields and off-region pools before synth', () => {
  for (const overrides of [
    {handlerArn:handlerArn.replace(':live',':candidate')},
    {handlerArn:handlerArn.replace(':live','')},
    {mode:'PROTECTED_PLAN_ONLY'},
    {account:'112111111111'},
    {userPoolId:'us-west-2_1234'},
    {clientId:'@invalid'},
    {issuer:'https://not-cognito.example.invalid'},
  ]) assert.throws(() => makeIngressCandidate(new App(),{...ingressFixture,...overrides}));
});
