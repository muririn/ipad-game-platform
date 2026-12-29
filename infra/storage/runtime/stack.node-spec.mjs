import { Buffer } from "node:buffer";
import { App } from 'aws-cdk-lib';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deepEqual, equal, match, ok, throws } from 'node:assert/strict';
import { after, test } from 'node:test';
import { makeRuntimeCandidate, synthOfflineFixture } from './stack.mjs';

const outdir = mkdtempSync(join(tmpdir(),'ipad-runtime-cdk-fixture-'));
const template = synthOfflineFixture(outdir,'hmac-reference');
const opaque = synthOfflineFixture(join(outdir,'opaque'),'opaque-greenfield');
after(()=>rmSync(outdir,{recursive:true,force:true}));
const find = (type) => Object.entries(template.Resources).filter(([,r])=>r.Type===type);
function one(type) {
  const list = find(type);
  equal(list.length,1,type);
  return list[0];
}
const f = one('AWS::Lambda::Function');
const role = one('AWS::IAM::Role');
const boundary = one('AWS::IAM::ManagedPolicy');

test('node24 serverless function reads a versioned digest-addressed ZIP from a private artifact store',()=>{
  const [, {Properties:p}] = f;
  equal(p.Runtime,'nodejs24.x');
  equal(p.Handler,'index.handler');
  deepEqual(p.Architectures,['arm64']);
  equal(p.Timeout,7);
  equal(p.ReservedConcurrentExecutions,4);
  equal(p.MemorySize,256);
  equal(p.Code.S3Bucket,'ipad-game-lambda-artifacts-111111111111-ap-northeast-1');
  equal(p.Code.S3ObjectVersion,'SynthOnlyFixture');
  match(p.Code.S3Key,/^releases\/runtime\/sha256\/[0-9a-f]{64}\/lambda\.zip$/);
  deepEqual(p.Role,{'Fn::GetAtt':[role[0],'Arn']});
  equal(p.VpcConfig,undefined);
  const [lgid,lg] = one('AWS::Logs::LogGroup');
  equal(lg.Properties.RetentionInDays,14);
  equal(lg.DeletionPolicy,'Retain');
  equal(p.LoggingConfig.LogGroup,lg.Properties.LogGroupName);
  ok(f[1].DependsOn.includes(lgid));
  for (const type of ['AWS::Lambda::Url','AWS::EC2::VPC','AWS::EC2::NatGateway','AWS::ECS::Service',
    'AWS::SecretsManager::Secret','AWS::KMS::Key','AWS::S3::Bucket','AWS::DynamoDB::Table']) equal(find(type).length,0,type);
});
test('only existing protected-table item actions, index Query, exact log streams and single secret ARN',()=>{
  const table = 'arn:aws:dynamodb:ap-northeast-1:111111111111:table/ipad-game-data';
  const logs = 'arn:aws:logs:ap-northeast-1:111111111111:log-group:/aws/lambda/ipad-game-platform-live-api:log-stream:*';
  const key = 'arn:aws:secretsmanager:ap-northeast-1:111111111111:secret:ipad-game/score-owner-Ab12Cd';
  const expected = [
    {Effect:'Allow',Action:['dynamodb:GetItem','dynamodb:PutItem','dynamodb:UpdateItem'],Resource:table},
    {Effect:'Allow',Action:['dynamodb:Query'],Resource:table+'/index/ScoreRankingV1'},
    {Effect:'Allow',Action:['logs:CreateLogStream','logs:PutLogEvents'],Resource:logs},
    {Effect:'Allow',Action:['secretsmanager:GetSecretValue'],Resource:key},
  ];
  const p = role[1].Properties;
  equal(p.Path,'/ipad-game/protected-runtime/');
  deepEqual(p.AssumeRolePolicyDocument.Statement,[{Effect:'Allow',Principal:{Service:'lambda.amazonaws.com'},Action:'sts:AssumeRole'}]);
  equal(p.ManagedPolicyArns,undefined);
  deepEqual(p.PermissionsBoundary,{'Fn::GetAtt':[boundary[0],'PolicyArn']});
  deepEqual(p.Policies[0].PolicyDocument.Statement,expected);
  const bd = boundary[1].Properties.PolicyDocument.Statement;
  deepEqual(bd.filter(s=>s.Effect==='Allow'),expected);
  for (const expect of expected) ok(bd.some(s=>s.Effect==='Deny' && JSON.stringify(s.Action)===JSON.stringify(expect.Action) && s.NotResource===expect.Resource));
  deepEqual(bd.find(s=>s.NotAction).NotAction,expected.flatMap(s=>s.Action));
  equal(f[1].Properties.Environment.Variables.SCORE_OWNER_MODE,'hmac-reference');
  equal(f[1].Properties.Environment.Variables.SCORE_OWNER_SECRET_ARN,key);
  ok(!JSON.stringify(template).includes('SCORE_OWNER_KEY_HEX'));
  ok(!JSON.stringify(template).includes('{{resolve:'));
  ok(!JSON.stringify(template.Outputs).includes(key));
});
test('published artifact checksum and JWT integrations always use the qualified live alias',()=>{
  const [vid,v] = one('AWS::Lambda::Version');
  const [aid,a] = one('AWS::Lambda::Alias');
  equal(a.Properties.Name,'live');
  deepEqual(a.Properties.FunctionVersion,{'Fn::GetAtt':[vid,'Version']});
  deepEqual(a.Properties.FunctionName,{Ref:f[0]});
  equal(v.DeletionPolicy,'Retain');
  const sha = f[1].Properties.Code.S3Key.split('/')[3];
  equal(v.Properties.CodeSha256,Buffer.from(sha,'hex').toString('base64'));
  const expectedArn = {'Fn::GetAtt':[aid,'AliasArn']};
  deepEqual(one('AWS::ApiGatewayV2::Integration')[1].Properties.IntegrationUri,expectedArn);
  equal(one('AWS::ApiGatewayV2::Stage')[1].Properties.DefaultRouteSettings.ThrottlingRateLimit,5);
  equal(find('AWS::ApiGatewayV2::Route').length,6);
  equal(find('AWS::Lambda::Permission').length,6);
  for (const [, {Properties:p}] of find('AWS::ApiGatewayV2::Route')) {
    equal(p.AuthorizationType,'JWT');
    equal(p.AuthorizationScopes.length,1);
  }
  for (const [, {Properties:p}] of find('AWS::Lambda::Permission')) {
    deepEqual(p.FunctionName,expectedArn);
    equal(p.Principal,'apigateway.amazonaws.com');
  }
});
test('fails closed for missing fixture opt-in, real destination and unversioned artifacts',()=>{
  const foo = {
    mode:'SYNTH_ONLY', account:'111111111111', appOrigin:'https://release.example.invalid',
    domainPrefix:'fixture-ipad-auth', ownerMode:'hmac-reference',
    secretArn:'arn:aws:secretsmanager:ap-northeast-1:111111111111:secret:ipad-game/score-owner-Ab12Cd',
    artifact:{bucket:'ipad-game-lambda-artifacts-111111111111-ap-northeast-1',objectVersion:'Fixture',sha256:'f'.repeat(64)},
  };
  throws(()=>makeRuntimeCandidate(new App(),{...foo, mode:'PRODUCTION'}),/HOLD/);
  throws(()=>makeRuntimeCandidate(new App(),{...foo,account:'123456789012'}),/fixture account/);
  throws(()=>makeRuntimeCandidate(new App(),{...foo,appOrigin:'https://example.com'}),/non-routable/);
  throws(()=>makeRuntimeCandidate(new App(),{...foo,secretArn:foo.secretArn+'*'}),/exact fixed-name/);
  throws(()=>makeRuntimeCandidate(new App(),{...foo,artifact:{...foo.artifact,objectVersion:'null'}}),/immutable/);
  throws(()=>makeRuntimeCandidate(new App(),{...foo,ownerMode:undefined}),/explicit owner mode/i);
  throws(()=>makeRuntimeCandidate(new App(),{...foo,ownerMode:'opaque-greenfield'}),/empty-score/);
  throws(()=>makeRuntimeCandidate(new App(),{...foo,ownerMode:'opaque-greenfield',secretArn:undefined,opaquePreflight:'unknown'}),/empty-score/);
  throws(()=>makeRuntimeCandidate(new App(),{...foo,ownerMode:'hmac-reference',opaquePreflight:'SYNTHETIC_EMPTY_SCORE_TABLE'}),/does not take/);
  throws(()=>makeRuntimeCandidate(new App(),{...foo,ownerMode:'opaque-greenfield',opaquePreflight:'SYNTHETIC_EMPTY_SCORE_TABLE'}),/no secret reference/);
});


test('opaque greenfield uses the pre-existing boundary and removes every secret path',()=>{
  const values = Object.values(opaque.Resources);
  const exec = values.find(r=>r.Type==='AWS::IAM::Role').Properties;
  const env = values.find(r=>r.Type==='AWS::Lambda::Function').Properties.Environment.Variables;
  equal(exec.PermissionsBoundary,'arn:aws:iam::111111111111:policy/ipad-game-runtime-boundary');
  equal(exec.Path,'/ipad-game/protected-runtime/');
  equal(env.SCORE_OWNER_MODE,'opaque-greenfield');
  equal(values.filter(r=>r.Type==='AWS::IAM::ManagedPolicy').length,0);
  equal(values.filter(r=>r.Type==='AWS::ApiGatewayV2::Route' && r.Properties.AuthorizationType==='JWT').length,6);
  deepEqual(exec.Policies[0].PolicyDocument.Statement,role[1].Properties.Policies[0].PolicyDocument.Statement.slice(0,3));
  ok(!JSON.stringify(opaque).includes('secretsmanager'));
  ok(!JSON.stringify(opaque).includes('SCORE_OWNER_SECRET_ARN'));
  ok(!JSON.stringify(opaque).includes('SCORE_OWNER_KEY_HEX'));
});

test('protected Tokyo plan pins its real-shape inputs but never authorizes deployment', () => {
  const account = '222222222222';
  const options = {
    mode:'PROTECTED_PLAN_ONLY', ingress:'held', account, appOrigin:'https://d0123abcd1234.cloudfront.net',
    domainPrefix:'ipad-game-fixture012', ownerMode:'opaque-greenfield',
    runtimeBoundaryArn:'arn:aws:iam::'+account+':policy/ipad-game-runtime-boundary',
    artifact:{bucket:'ipad-game-lambda-artifacts-'+account+'-ap-northeast-1',objectVersion:'NoNetworkCaseA',sha256:'1'.repeat(64)},
  };
  const app = new App();
  const stack = makeRuntimeCandidate(app,options);
  equal(stack.stackName,'ipad-game-app-runtime');
  equal(stack.region,'ap-northeast-1');
  const plan = app.synth().getStackArtifact(stack.artifactId).template;
  const res = Object.values(plan.Resources);
  const fn = res.find(r=>r.Type==='AWS::Lambda::Function').Properties;
  const role = res.find(r=>r.Type==='AWS::IAM::Role').Properties;
  equal(role.PermissionsBoundary,options.runtimeBoundaryArn);
  equal(fn.Code.S3ObjectVersion,options.artifact.objectVersion);
  equal(fn.Environment.Variables.APP_ORIGIN,options.appOrigin);
  equal(fn.Environment.Variables.SCORE_OWNER_MODE,'opaque-greenfield');
  equal(res.some(r=>r.Type==='AWS::IAM::ManagedPolicy'),false);
  ok(!JSON.stringify(plan).includes('SCORE_OWNER_SECRET'));
  equal(fn.ReservedConcurrentExecutions,0);
  const pools = Object.entries(plan.Resources).filter(([,r])=>r.Type==='AWS::Cognito::UserPool');
  const clients = Object.entries(plan.Resources).filter(([,r])=>r.Type==='AWS::Cognito::UserPoolClient');
  equal(pools.length,1);
  equal(clients.length,1);
  const [[poolId,pool]] = pools;
  const [[clientId,client]] = clients;
  equal(pool.Properties.AdminCreateUserConfig.AllowAdminCreateUserOnly,true);
  deepEqual(client.Properties.UserPoolId,{Ref:poolId});
  deepEqual(fn.Environment.Variables.COGNITO_CLIENT_ID,{Ref:clientId});
  const issuer = {'Fn::Join':['',['https://cognito-idp.ap-northeast-1.amazonaws.com/',{Ref:poolId}]]};
  deepEqual(fn.Environment.Variables.COGNITO_ISSUER,issuer);
  const issuerOutputs = Object.entries(plan.Outputs).filter(([id])=>/UserPoolIssuer(?:[A-F0-9]{8})?$/.test(id));
  equal(issuerOutputs.length,1);
  deepEqual(issuerOutputs[0][1].Value,issuer);
  equal(plan.Outputs?.ApiOrigin,undefined);
  ok(res.every(r=>!r.Type.startsWith('AWS::ApiGatewayV2::') && r.Type!=='AWS::Lambda::Permission'));

  for (const bad of [
    {ingress:undefined},
    {ingress:'automatic'},
    {ingress:'enabled'},
    {appOrigin:options.appOrigin+'/callback'},
    {appOrigin:'https://game.example.com'},
    {runtimeBoundaryArn:options.runtimeBoundaryArn+'-unknown'},
    {account:'111111111111'},
    {secretArn:undefined},
    {opaquePreflight:'SYNTHETIC_EMPTY_SCORE_TABLE'},
    {ownerMode:'hmac-reference'},
    {artifact:{...options.artifact,objectVersion:'SynthOnlyFixture'}},
    {artifact:{...options.artifact,bucket:'wrong-region'}},
  ]) throws(()=>makeRuntimeCandidate(new App(),{...options,...bad}));
});

test('billing scope is explicit on all candidate cost-bearing resource types including API stage',()=>{
  const required = new Set(['AWS::Cognito::UserPool','AWS::ApiGatewayV2::Api','AWS::ApiGatewayV2::Stage',
    'AWS::Logs::LogGroup','AWS::Lambda::Function']);
  for (const r of Object.values(opaque.Resources)) {
    if (!required.delete(r.Type)) continue;
    const tags = r.Properties.Tags ?? r.Properties.UserPoolTags;
    const value = Array.isArray(tags) ? tags.find(t=>t.Key==='IpadGameBudgetScope')?.Value
      : tags.IpadGameBudgetScope;
    equal(value,'production',r.Type);
  }
  equal(required.size,0);
});

test('private home tour is opt-in, paired and version-pinned in a held Tokyo plan',()=>{
  const account='222222222222';
  const base={mode:'PROTECTED_PLAN_ONLY',ingress:'held',account,appOrigin:'https://d0123abcd1234.cloudfront.net',
    domainPrefix:'ipad-game-fixture012', ownerMode:'opaque-greenfield',
    runtimeBoundaryArn:'arn:aws:iam::'+account+':policy/ipad-game-runtime-boundary',
    artifact:{bucket:'ipad-game-lambda-artifacts-'+account+'-ap-northeast-1',objectVersion:'NoNetworkCaseA',sha256:'1'.repeat(64)}};
  function synth(options) {
    const app=new App({autoSynth:false,analyticsReporting:false});
    const stack=makeRuntimeCandidate(app,options);
    return app.synth().getStackArtifact(stack.artifactId).template;
  }
  const off=synth(base), opt=synth({...base,enableHomeTourParameters:true});
  const resources=(t,type)=>Object.values(t.Resources).find(r=>r.Type===type).Properties;
  const f='AWS::Lambda::Function', v='AWS::Lambda::Version', a='AWS::Lambda::Alias';
  const offEnv=resources(off,f).Environment.Variables, optEnv=resources(opt,f).Environment.Variables;
  equal(Object.hasOwn(offEnv,'HOME_TOUR_OWNER_SUB'),false);
  equal(off.Parameters?.HomeTourOwnerSub,undefined);
  deepEqual(resources(opt,a),resources(off,a));
  equal(resources(opt,f).ReservedConcurrentExecutions,0);
  deepEqual(opt.Outputs,off.Outputs);
  for (const [env,param] of [['HOME_TOUR_OWNER_SUB','HomeTourOwnerSub'],['HOME_TOUR_SITES_URL','HomeTourSitesUrl']]) {
    equal(opt.Parameters[param].NoEcho,true);
    equal(opt.Parameters[param].Default,'');
    deepEqual(optEnv[env],{'Fn::If':['HomeTourEnabled',{Ref:param},{Ref:'AWS::NoValue'}]});
  }
  equal(opt.Parameters.HomeTourConfigGeneration.Default,'0');
  deepEqual(opt.Conditions.HomeTourEnabled,{'Fn::And':[
    {'Fn::Not':[{'Fn::Equals':[{Ref:'HomeTourOwnerSub'},'']}]},
    {'Fn::Not':[{'Fn::Equals':[{Ref:'HomeTourSitesUrl'},'']}]},
    {'Fn::Not':[{'Fn::Equals':[{Ref:'HomeTourConfigGeneration'},'0']}]},
  ]});
  deepEqual(resources(opt,v).Description,{'Fn::Join':['',[resources(off,v).Description+' home-tour-config ',{Ref:'HomeTourConfigGeneration'}]]});
  const validUrl=new RegExp(opt.Parameters.HomeTourSitesUrl.AllowedPattern);
  ok(validUrl.test('')); ok(validUrl.test('https://tour-view.example.chatgpt.site/'));
  for (const bad of ['https://tour-view.exampleXchatgptXsite','https://tour-view.example.chatgpt.site/share','https://tour-view.example.chatgpt.site?key=x']) {
    equal(validUrl.test(bad),false);
  }
  throws(()=>synth({...base,enableHomeTourParameters:'true'}),/explicit protected plan/);
  throws(()=>synth({...base,homeTourOwnerSub:'fixture-sub'}),/not synth inputs/);
  throws(()=>synth({...base,HOME_TOUR_SITES_URL:'https://tour-view.example.chatgpt.site'}),/not synth inputs/);
});
