import { Aws, CfnOutput, RemovalPolicy, Stack, Token } from 'aws-cdk-lib';
import { CfnApi, CfnAuthorizer, CfnIntegration, CfnRoute, CfnStage } from 'aws-cdk-lib/aws-apigatewayv2';
import { CfnUserPool, CfnUserPoolClient, CfnUserPoolDomain, CfnUserPoolResourceServer } from 'aws-cdk-lib/aws-cognito';
import { CfnPermission } from 'aws-cdk-lib/aws-lambda';
import { Construct } from 'constructs';
import { URL } from 'node:url';

const region = 'ap-northeast-1';
const stageName = '$default';
const resourceServerId = 'ipad-game-api';
const readScope = resourceServerId + '/read';
const writeScope = resourceServerId + '/write';

const routes = Object.freeze([
  Object.freeze({ id: 'GetHomeTour', method: 'GET', route: '/api/private-apps/home-tour', invoke: 'api/private-apps/home-tour', scope: readScope }),
  Object.freeze({ id: 'GetSave', method: 'GET', route: '/api/games/{gameId}/save', invoke: 'api/games/*/save', scope: readScope }),
  Object.freeze({ id: 'PutSave', method: 'PUT', route: '/api/games/{gameId}/save', invoke: 'api/games/*/save', scope: writeScope }),
  Object.freeze({ id: 'StartRun', method: 'POST', route: '/api/games/{gameId}/runs', invoke: 'api/games/*/runs', scope: writeScope }),
  Object.freeze({ id: 'GetRanking', method: 'GET', route: '/api/games/{gameId}/ranking', invoke: 'api/games/*/ranking', scope: readScope }),
  Object.freeze({ id: 'FinishRun', method: 'POST', route: '/api/runs/{runId}/finish', invoke: 'api/runs/*/finish', scope: writeScope }),
]);

function validate(scope, appOrigin, domainPrefix) {
  if (Stack.of(scope).region !== region) throw new Error('Tokyo region is required');
  if (typeof appOrigin !== 'string' || Token.isUnresolved(appOrigin)) throw new Error('A literal HTTPS app origin is required');
  const url = new URL(appOrigin);
  if (url.protocol !== 'https:' || url.origin !== appOrigin ||
      !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname) || url.port) {
    throw new Error('Use a canonical HTTPS app origin without a path, port, query, or fragment');
  }
  if (typeof domainPrefix !== 'string' || !/^[a-z0-9](?:[a-z0-9-]{1,47}[a-z0-9])$/.test(domainPrefix) ||
      /amazon|cognito|aws/.test(domainPrefix)) throw new Error('Use an eligible Cognito prefix of 3–49 characters');
}

export class GameAuth extends Construct {
  #clientId;
  #issuer;
  #wired = false;

  constructor(scope, id, { appOrigin, domainPrefix }) {
    validate(scope, appOrigin, domainPrefix);
    super(scope, id);

    const pool = new CfnUserPool(this, 'UserPool', {
      adminCreateUserConfig: { allowAdminCreateUserOnly: true },
      usernameAttributes: ['email'],
      autoVerifiedAttributes: ['email'],
      accountRecoverySetting: { recoveryMechanisms: [{ name: 'verified_email', priority: 1 }] },
      deletionProtection: 'ACTIVE',
      emailConfiguration: { emailSendingAccount: 'COGNITO_DEFAULT' },
      mfaConfiguration: 'OFF', // A lightweight player pool, not AWS operator IAM MFA.
      policies: { passwordPolicy: {
        minimumLength: 12, requireLowercase: true, requireUppercase: true,
        requireNumbers: true, requireSymbols: true, temporaryPasswordValidityDays: 3,
      } },
      schema: [{ name: 'email', attributeDataType: 'String', required: true, mutable: true }],
      usernameConfiguration: { caseSensitive: false },
      userPoolTier: 'LITE',
      userAttributeUpdateSettings: { attributesRequireVerificationBeforeUpdate: ['email'] },
    });
    pool.applyRemovalPolicy(RemovalPolicy.RETAIN);

    const resourceServer = new CfnUserPoolResourceServer(this, 'ResourceServer', {
      identifier: resourceServerId, name: 'Game API', userPoolId: pool.ref,
      scopes: [
        { scopeName: 'read', scopeDescription: 'Read saved games and rankings' },
        { scopeName: 'write', scopeDescription: 'Save games and submit runs' },
      ],
    });
    const callbackUri = appOrigin + '/auth/callback';
    const logoutUri = appOrigin + '/';
    const client = new CfnUserPoolClient(this, 'PublicClient', {
      userPoolId: pool.ref, generateSecret: false,
      supportedIdentityProviders: ['COGNITO'],
      allowedOAuthFlowsUserPoolClient: true,
      allowedOAuthFlows: ['code'],
      allowedOAuthScopes: ['openid', readScope, writeScope],
      callbackUrLs: [callbackUri], defaultRedirectUri: callbackUri,
      logoutUrLs: [logoutUri],
      explicitAuthFlows: ['ALLOW_REFRESH_TOKEN_AUTH'],
      preventUserExistenceErrors: 'ENABLED', enableTokenRevocation: true,
      authSessionValidity: 3,
      accessTokenValidity: 10, idTokenValidity: 10, refreshTokenValidity: 1,
      tokenValidityUnits: { accessToken: 'minutes', idToken: 'minutes', refreshToken: 'days' },
    });
    client.addResourceDependency(resourceServer);

    new CfnUserPoolDomain(this, 'HostedDomain', { domain: domainPrefix, userPoolId: pool.ref, managedLoginVersion: 1 });
    this.#clientId = client.ref;
    this.#issuer = 'https://cognito-idp.' + region + '.amazonaws.com/' + pool.ref;
    this.authOrigin = 'https://' + domainPrefix + '.auth.' + region + '.amazoncognito.com';
    this.runtimeEnvironment = Object.freeze({
      APP_ORIGIN: appOrigin, COGNITO_ISSUER: this.#issuer, COGNITO_CLIENT_ID: this.#clientId,
      API_READ_SCOPE: readScope, API_WRITE_SCOPE: writeScope,
    });
    new CfnOutput(this, 'UserPoolId', { value: pool.ref });
    new CfnOutput(this, 'UserPoolClientId', { value: client.ref });
    new CfnOutput(this, 'UserPoolIssuer', { value: this.#issuer });
    new CfnOutput(this, 'HostedAuthOrigin', { value: this.authOrigin });
  }

  // Pass the deployment alias (preferred) or function ARN from this stack; this
  // construct does not create any URL, alter the execution role, or grant IAM to CI.
  bindGameApi(handlerArn) {
    if (this.#wired) throw new Error('Game API is already bound');
    if (typeof handlerArn !== 'string' || (!Token.isUnresolved(handlerArn) &&
        !/^arn:aws:lambda:ap-northeast-1:[0-9]{12}:function:[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)?$/.test(handlerArn))) {
      throw new Error('Pass a Tokyo game Lambda or alias ARN');
    }
    this.#wired = true;
    return bindFixedGameApi(this, { handlerArn, clientId: this.#clientId, issuer: this.#issuer });
  }
}

// Split composition candidate; the caller retains responsibility for admission.
export function bindFixedGameApi(scope, {handlerArn, clientId, issuer}) {
    const api = new CfnApi(scope, 'HttpApi', { protocolType: 'HTTP', name: 'ipad-game-authenticated' });
    const authorizer = new CfnAuthorizer(scope, 'Authorizer', {
      apiId: api.ref, name: 'CognitoGameAccessToken', authorizerType: 'JWT',
      identitySource: ['$request.header.Authorization'],
      jwtConfiguration: { audience: [clientId], issuer: issuer },
    });
    const integration = new CfnIntegration(scope, 'GameLambda', {
      apiId: api.ref, integrationType: 'AWS_PROXY', integrationUri: handlerArn,
      payloadFormatVersion: '2.0', timeoutInMillis: 6000,
    });
    const permissions = routes.map(({ id, method, invoke }) => new CfnPermission(scope, id + 'Invoke', {
      action: 'lambda:InvokeFunction', functionName: handlerArn,
      principal: 'apigateway.amazonaws.com', sourceAccount: Aws.ACCOUNT_ID,
      sourceArn: Stack.of(scope).formatArn({
        service: 'execute-api', resource: api.ref,
        resourceName: stageName + '/' + method + '/' + invoke,
      }),
    }));
    const gatewayRoutes = routes.map(({ id, method, route, scope: requiredScope }) => new CfnRoute(scope, id, {
      apiId: api.ref, routeKey: method + ' ' + route, target: 'integrations/' + integration.ref,
      authorizationType: 'JWT', authorizerId: authorizer.ref, authorizationScopes: [requiredScope],
    }));
    const stage = new CfnStage(scope, 'Stage', {
      apiId: api.ref, stageName, autoDeploy: true,
      defaultRouteSettings: { detailedMetricsEnabled: false, throttlingRateLimit: 5, throttlingBurstLimit: 10 },
    });
    for (const dependency of [...permissions, ...gatewayRoutes]) stage.addResourceDependency(dependency);
    return Object.freeze({ apiId: api.ref, apiEndpoint: api.attrApiEndpoint });
}
