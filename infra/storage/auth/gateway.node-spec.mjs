import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { deepEqual, equal, match, ok, throws } from 'node:assert/strict';
import test from 'node:test';
import { GameAuth } from './gateway.mjs';

const fakeOrigin = 'https://ipad.example.invalid';
const fakeArn = 'arn:aws:lambda:ap-northeast-1:111111111111:function:game-handler:live';
const fixture = { appOrigin: fakeOrigin, domainPrefix: 'mock-ipad-dev' };

function newStack(region = 'ap-northeast-1') {
  return new Stack(new App(), 'GameStack', { env: { region } });
}
function make() {
  const stack = newStack();
  const auth = new GameAuth(stack, 'GameAuth', fixture);
  auth.bindGameApi(fakeArn);
  return { stack, template: Template.fromStack(stack).toJSON(), auth };
}
function find(template, type) {
  return Object.entries(template.Resources).filter(([, item]) => item.Type === type);
}
function one(template, type) {
  const result = find(template,type);
  equal(result.length, 1, type);
  return result[0];
}

test('pool is deletion-protected, invite-only, email-only, and retained', () => {
  const { template } = make();
  const [, pool] = one(template, 'AWS::Cognito::UserPool');
  equal(pool.DeletionPolicy, 'Retain');
  equal(pool.UpdateReplacePolicy, 'Retain');
  equal(pool.Properties.DeletionProtection, 'ACTIVE');
  equal(pool.Properties.AdminCreateUserConfig.AllowAdminCreateUserOnly, true);
  deepEqual(pool.Properties.UsernameAttributes, ['email']);
  deepEqual(pool.Properties.AutoVerifiedAttributes, ['email']);
  deepEqual(pool.Properties.AccountRecoverySetting.RecoveryMechanisms, [{ Name: 'verified_email', Priority: 1 }]);
  equal(pool.Properties.SmsConfiguration, undefined);
  equal(JSON.stringify(template).includes('phone_number'), false);
});
test('exact app redirect, public code-only grant, and distinct access scopes', () => {
  const { template } = make();
  const [poolId] = one(template, 'AWS::Cognito::UserPool');
  const [resourceId, resource] = one(template, 'AWS::Cognito::UserPoolResourceServer');
  const [, client] = one(template, 'AWS::Cognito::UserPoolClient');
  deepEqual(client.Properties.UserPoolId, { Ref: poolId });
  ok(client.DependsOn.includes(resourceId));
  deepEqual(client.Properties.CallbackURLs, [fakeOrigin + '/auth/callback']);
  deepEqual(client.Properties.LogoutURLs, [fakeOrigin + '/']);
  equal(client.Properties.GenerateSecret, false);
  deepEqual(client.Properties.AllowedOAuthFlows, ['code']);
  deepEqual(client.Properties.AllowedOAuthScopes, ['openid', 'ipad-game-api/read', 'ipad-game-api/write']);
  deepEqual(resource.Properties.Scopes.map(s => s.ScopeName), ['read', 'write']);
  deepEqual(client.Properties.ExplicitAuthFlows, ['ALLOW_REFRESH_TOKEN_AUTH']);
  equal(client.Properties.AccessTokenValidity, 10);
});
test('only six explicit JWT routes, exact scopes, no CORS or URL', () => {
  const { auth, template } = make();
  const [apiId, api] = one(template, 'AWS::ApiGatewayV2::Api');
  const [clientId] = one(template, 'AWS::Cognito::UserPoolClient');
  const [authId, jwt] = one(template, 'AWS::ApiGatewayV2::Authorizer');
  const [, integration] = one(template, 'AWS::ApiGatewayV2::Integration');
  deepEqual(jwt.Properties.IdentitySource, ['$request.header.Authorization']);
  deepEqual(jwt.Properties.ApiId, { Ref: apiId });
  equal(jwt.Properties.AuthorizerType, 'JWT');
  deepEqual(jwt.Properties.JwtConfiguration.Audience, [{ Ref: clientId }]);
  match(JSON.stringify(jwt.Properties.JwtConfiguration.Issuer), /https:\/\/cognito-idp\.ap-northeast-1\.amazonaws\.com\//);
  equal(integration.Properties.PayloadFormatVersion, '2.0');
  equal(integration.Properties.IntegrationUri, fakeArn);
  equal(integration.Properties.CredentialsArn, undefined);
  equal(api.Properties.CorsConfiguration, undefined);
  equal(api.Properties.Target, undefined);
  const authorizedRoutes = find(template, 'AWS::ApiGatewayV2::Route');
  deepEqual(Object.fromEntries(authorizedRoutes.map(([, { Properties: p }]) => {
    equal(p.AuthorizationType, 'JWT');
    deepEqual(p.AuthorizerId, { Ref: authId });
    deepEqual(p.ApiId, { Ref: apiId });
    equal(p.AuthorizationScopes.length, 1);
    return [p.RouteKey, p.AuthorizationScopes[0]];
  })), {
    'GET /api/private-apps/home-tour': 'ipad-game-api/read',
    'GET /api/games/{gameId}/save': 'ipad-game-api/read',
    'PUT /api/games/{gameId}/save': 'ipad-game-api/write',
    'POST /api/games/{gameId}/runs': 'ipad-game-api/write',
    'GET /api/games/{gameId}/ranking': 'ipad-game-api/read',
    'POST /api/runs/{runId}/finish': 'ipad-game-api/write',
  });
  equal(find(template, 'AWS::Lambda::Url').length, 0);
  equal(find(template, 'AWS::Cognito::IdentityPool').length, 0);
  const [, stage] = one(template, 'AWS::ApiGatewayV2::Stage');
  equal(stage.Properties.StageName, '$default');
  equal(stage.Properties.DefaultRouteSettings.ThrottlingRateLimit, 5);
  for (const [routeId] of authorizedRoutes) ok(stage.DependsOn.includes(routeId));
  deepEqual(Object.keys(template.Outputs).map(k => k.replace(/[0-9A-F]{8}$/, '').replace(/^GameAuth/, '')).sort(),
    ['HostedAuthOrigin','UserPoolClientId','UserPoolId','UserPoolIssuer']);
  deepEqual(Object.keys(auth.runtimeEnvironment).sort(),
    ['API_READ_SCOPE','API_WRITE_SCOPE','APP_ORIGIN','COGNITO_CLIENT_ID','COGNITO_ISSUER']);
});
test('Lambda grants are restricted to the API, stage, verb, path shape and same account', () => {
  const { template } = make();
  const [apiId] = one(template, 'AWS::ApiGatewayV2::Api');
  const [, stage] = one(template,'AWS::ApiGatewayV2::Stage');
  const suffixes = find(template, 'AWS::Lambda::Permission').map(([id,{ Properties: p }]) => {
    equal(p.Principal, 'apigateway.amazonaws.com');
    equal(p.Action, 'lambda:InvokeFunction');
    equal(p.FunctionName, fakeArn);
    deepEqual(p.SourceAccount, { Ref: 'AWS::AccountId' });
    ok(stage.DependsOn.includes(id));
    const [, parts] = p.SourceArn['Fn::Join'];
    deepEqual(parts.at(-2), { Ref: apiId });
    const arnSuffix = parts.at(-1);
    equal(arnSuffix.split('*').length - 1, id.includes('GetHomeTourInvoke') ? 0 : 1);
    return arnSuffix;
  });
  deepEqual(suffixes.sort(), [
    '/$default/GET/api/games/*/ranking',
    '/$default/GET/api/games/*/save',
    '/$default/GET/api/private-apps/home-tour',
    '/$default/POST/api/games/*/runs',
    '/$default/POST/api/runs/*/finish',
    '/$default/PUT/api/games/*/save',
  ]);
});
test('fail closed on plain HTTP, wildcards, origins with paths, other regions and multiple binds', () => {
  for (const appOrigin of ['http://ipad.example.invalid','https://*.example.invalid','https://ipad.example.invalid/',
    'https://ipad.example.invalid?extra=true','https://ipad.example.invalid:8443','https://127.0.0.1','https://localhost']) {
    throws(() => new GameAuth(newStack(), 'GameAuth', {...fixture, appOrigin}));
  }
  throws(() => new GameAuth(newStack('us-east-1'), 'GameAuth', fixture));
  throws(() => new GameAuth(newStack(), 'GameAuth', {...fixture, domainPrefix: 'aws-cognito'}));
  const auth = new GameAuth(newStack(), 'GameAuth', fixture);
  throws(() => auth.bindGameApi('arn:aws:lambda:us-east-1:111111111111:function:something'));
  auth.bindGameApi(fakeArn);
  throws(() => auth.bindGameApi(fakeArn));
});
