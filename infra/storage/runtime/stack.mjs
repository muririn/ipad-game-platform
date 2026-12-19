import { Buffer } from "node:buffer";
import { App, ArnFormat, BootstraplessSynthesizer, CfnCondition, CfnOutput, CfnParameter, Fn, RemovalPolicy, Stack } from 'aws-cdk-lib';
import { CfnManagedPolicy, CfnRole } from 'aws-cdk-lib/aws-iam';
import { CfnAlias, CfnFunction, CfnVersion } from 'aws-cdk-lib/aws-lambda';
import { CfnLogGroup } from 'aws-cdk-lib/aws-logs';
import { createHash } from 'node:crypto';
import { tagGameBilling } from '../budget-scope.mjs';
import { GameAuth } from '../auth/gateway.mjs';

const region = 'ap-northeast-1';
const table = 'ipad-game-data';
const functionName = 'ipad-game-platform-live-api';
const rolePath = '/ipad-game/protected-runtime/';
const logGroupName = '/aws/lambda/' + functionName;
const assetKeyBase = 'releases/runtime/sha256/';
const fixtureFlag = 'SYNTH_ONLY';
const planFlag = 'PROTECTED_PLAN_ONLY';
const fixtureProof = 'SYNTHETIC_EMPTY_SCORE_TABLE';
const secretFixture = 'arn:aws:secretsmanager:ap-northeast-1:111111111111:secret:ipad-game/score-owner-Ab12Cd';
const ddbBase = ['dynamodb:GetItem','dynamodb:PutItem','dynamodb:UpdateItem'];
const logWrites = ['logs:CreateLogStream','logs:PutLogEvents'];

function requireLiteral(input, pattern, wrong) {
  if (typeof input !== 'string' || !pattern.test(input)) throw new Error(wrong);
  return input;
}

function validate(options) {
  const { account, appOrigin, domainPrefix, ownerMode, opaquePreflight, secretArn, artifact, mode, runtimeBoundaryArn, ingress } = options;
  const plan = mode === planFlag;
  if (options.enableHomeTourParameters !== undefined &&
      (typeof options.enableHomeTourParameters !== 'boolean' || (!plan && options.enableHomeTourParameters))) {
    throw new Error('Home tour parameters require an explicit protected plan opt-in');
  }
  for (const key of ['homeTourOwnerSub','homeTourUrl','homeTourSitesUrl','HOME_TOUR_OWNER_SUB','HOME_TOUR_SITES_URL']) {
    if (Object.hasOwn(options,key)) throw new Error('Private home tour values are deployment parameters, not synth inputs');
  }
  if (!plan && mode !== fixtureFlag) throw new Error('HOLD: runtime must use a synthetic fixture or an explicit protected plan');
  if ((plan || ingress !== undefined) && ingress !== 'held' && ingress !== 'enabled') {
    throw new Error('Explicit runtime ingress stage required');
  }
  if (plan && ingress !== 'held') throw new Error('Protected runtime cannot activate ingress; use the separate plan');
  requireLiteral(account, /^[0-9]{12}$/, 'Explicit target account required');
  const expectedBoundary = 'arn:aws:iam::' + account + ':policy/ipad-game-runtime-boundary';
  if (plan) {
    if (account === '111111111111') throw new Error('Synthetic account is not a production plan target');
    requireLiteral(appOrigin, /^https:\/\/d[a-z0-9]{7,30}\.cloudfront\.net$/, 'Use the exact CloudFront HTTPS host');
    requireLiteral(domainPrefix, /^ipad-game-[a-z0-9]{8,32}$/, 'Use a dedicated game Cognito domain prefix');
    if (ownerMode !== 'opaque-greenfield' || Object.hasOwn(options,'secretArn') || Object.hasOwn(options,'opaquePreflight')) {
      throw new Error('This plan only supports explicit opaque-greenfield with no secret or synthetic proof');
    }
    if (runtimeBoundaryArn !== expectedBoundary) throw new Error('Exact existing runtime boundary ARN required');
  } else {
    requireLiteral(appOrigin, /^https:\/\/[a-z][a-z0-9-]{1,48}\.example\.invalid$/, 'Use a non-routable synth-only app origin fixture');
    if (account !== '111111111111') throw new Error('Synth-only fixture account required');
    if (runtimeBoundaryArn !== undefined) throw new Error('A boundary cannot be supplied in fixture mode');
    if (ownerMode === 'opaque-greenfield') {
      if (opaquePreflight !== fixtureProof || secretArn !== undefined) {
        throw new Error('Opaque mapping requires explicit empty-score synthetic evidence and no secret reference');
      }
    } else if (ownerMode === 'hmac-reference') {
      if (opaquePreflight !== undefined) throw new Error('HMAC reference mode does not take a greenfield proof');
      requireLiteral(secretArn, /^arn:aws:secretsmanager:ap-northeast-1:111111111111:secret:ipad-game\/score-owner-[A-Za-z0-9]{6}$/, 'Expected exact fixed-name, suffix-qualified Secrets Manager ARN fixture');
    } else {
      throw new Error('Explicit owner mode required; no HMAC-to-opaque fallback');
    }
  }
  if (typeof artifact !== 'object' || !artifact || Array.isArray(artifact)) throw new Error('Pinned ZIP descriptor required');
  const {bucket, objectVersion, sha256} = artifact;
  if (bucket !== 'ipad-game-lambda-artifacts-' + account + '-' + region ||
      typeof objectVersion !== 'string' || !/^[A-Za-z0-9._+/-]{1,1024}$/.test(objectVersion) || objectVersion === 'null' || (plan && objectVersion === 'SynthOnlyFixture')) {
    throw new Error('Expected private release bucket and immutable non-null object version');
  }
  requireLiteral(sha256, /^[0-9a-f]{64}$/, 'Pinned SHA-256 for exact ZIP required');
  return { account, appOrigin, domainPrefix, ownerMode, secretArn, plan, runtimeBoundaryArn, ingress, artifact: {bucket, objectVersion, sha256} };
}

export function makeRuntimeCandidate(app, options) {
  if (Object.hasOwn(options, 'fixtureNominalCapacity') && (options.mode !== fixtureFlag || options.ingress !== 'held' || options.fixtureNominalCapacity !== 4)) {
    throw new Error('Only the unconnected synth-only initial fixture can model a nominal capacity');
  }
  const {account,appOrigin,domainPrefix,ownerMode,secretArn,artifact,plan,runtimeBoundaryArn,ingress} = validate(options);
  const stack = new Stack(app,'IpadGameRuntimeCandidate',{
    env:{account,region}, synthesizer:new BootstraplessSynthesizer(),
    ...(plan ? {stackName:'ipad-game-app-runtime'} : {}),
    description:plan ? 'PLAN ONLY: verify Tokyo account and release prerequisites before any change set'
      : 'SYNTH ONLY fixture for the proposed Tokyo iPad game runtime; not release authorization',
  });
  tagGameBilling(stack);
  const auth = new GameAuth(stack,'GameAuth',{appOrigin,domainPrefix});
  let homeTourVariables = {};
  let homeTourVersionSuffix = '';
  if (options.enableHomeTourParameters === true) {
    const owner = new CfnParameter(stack,'HomeTourOwnerSub',{
      type:'String', default:'', noEcho:true, allowedPattern:'^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,63})?$',
    });
    const tour = new CfnParameter(stack,'HomeTourSitesUrl',{
      type:'String', default:'', noEcho:true, allowedPattern:'^(?:https://[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.chatgpt\\.site/?)?$',
    });
    const generation = new CfnParameter(stack,'HomeTourConfigGeneration',{
      type:'String', default:'0', allowedPattern:'^(?:0|[1-9][0-9]{0,8})$',
    });
    const differs = (parameter, value) => Fn.conditionNot(Fn.conditionEquals(parameter.valueAsString,value));
    const enabled = new CfnCondition(stack,'HomeTourEnabled',{
      expression:Fn.conditionAnd(differs(owner,''),differs(tour,''),differs(generation,'0')),
    });
    const optional = parameter => Fn.conditionIf(enabled.logicalId,parameter.valueAsString,Fn.ref('AWS::NoValue')).toString();
    homeTourVariables = {HOME_TOUR_OWNER_SUB:optional(owner), HOME_TOUR_SITES_URL:optional(tour)};
    // Never derive the version marker from the private parameters or put their values in metadata.
    homeTourVersionSuffix = ' home-tour-config ' + generation.valueAsString;
  }

  const logGroup = new CfnLogGroup(stack,'Logs',{logGroupName, retentionInDays:14});
  logGroup.applyRemovalPolicy(RemovalPolicy.RETAIN);

  const baseTable = stack.formatArn({partition:'aws',service:'dynamodb',resource:'table',resourceName:table});
  const rankIndex = baseTable + '/index/ScoreRankingV1';
  const streams = stack.formatArn({
    partition:'aws',service:'logs', resource:'log-group', resourceName:logGroupName + ':log-stream:*',
    arnFormat:ArnFormat.COLON_RESOURCE_NAME,
  });
  const exact = [
    [ddbBase,baseTable],
    [['dynamodb:Query'],rankIndex],
    [logWrites,streams],
    ...(ownerMode === 'hmac-reference' ? [[['secretsmanager:GetSecretValue'],secretArn]] : []),
  ];
  const allow = exact.map(([Action,Resource])=>({Effect:'Allow',Action,Resource}));
  // Opaque mode uses the named, pre-existing bootstrap boundary; it is never modified here.
  const ownerBoundary = ownerMode === 'hmac-reference' ? new CfnManagedPolicy(stack,'ExecutionBoundary',{
    path:rolePath, managedPolicyName:'ipad-game-platform-runtime-boundary',
    policyDocument:{Version:'2012-10-17', Statement:[
      ...allow,
      {Effect:'Deny',NotAction:exact.flatMap(([actions])=>actions),Resource:'*'},
      ...exact.map(([Action,NotResource])=>({Effect:'Deny',Action,NotResource})),
    ]},
  }) : undefined;
  const bootstrapBoundary = 'arn:aws:iam::' + account + ':policy/ipad-game-runtime-boundary';
  const role = new CfnRole(stack,'ExecutionRole',{
    path:rolePath, roleName:'ipad-game-platform-live-api',
    permissionsBoundary:ownerBoundary?.attrPolicyArn ?? (plan ? runtimeBoundaryArn : bootstrapBoundary),
    assumeRolePolicyDocument:{
      Version:'2012-10-17',
      Statement:[{Effect:'Allow',Principal:{Service:'lambda.amazonaws.com'},Action:'sts:AssumeRole'}],
    },
    policies:[{policyName:'ExactRuntimeDataAndLogs',
      policyDocument:{Version:'2012-10-17',Statement:allow}}],
  });

  const handler = new CfnFunction(stack,'Function',{
    functionName,
    code:{s3Bucket:artifact.bucket,s3Key:assetKeyBase + artifact.sha256 + '/lambda.zip',s3ObjectVersion:artifact.objectVersion},
    runtime:'nodejs24.x', handler:'index.handler', architectures:['arm64'],
    memorySize:256, timeout:7, reservedConcurrentExecutions:ingress === 'held' ? (options.fixtureNominalCapacity ?? 0) : 4,
    role:role.attrArn,
    loggingConfig:{logFormat:'JSON',applicationLogLevel:'WARN',systemLogLevel:'WARN',logGroup:logGroupName},
    environment:{variables:{
      ...auth.runtimeEnvironment, GAME_DATA_TABLE_NAME:table,
      SCORE_OWNER_MODE:ownerMode,
      ...homeTourVariables,
      ...(ownerMode === 'hmac-reference' ? {SCORE_OWNER_SECRET_ARN:secretArn} : {}),
    }},
  });
  handler.addResourceDependency(logGroup);
  // Version replacement on artifact/config fingerprint changes but never embeds secret material.
  const stamp = createHash('sha256').update(JSON.stringify([artifact, appOrigin, domainPrefix, ownerMode, secretArn, 'runtime-config-r2'])).digest('hex');
  const version = new CfnVersion(stack,'ReleaseVersion',{
    functionName:handler.ref, codeSha256:Buffer.from(artifact.sha256,'hex').toString('base64'),
    description:'Release bundle/config fingerprint ' + stamp + homeTourVersionSuffix,
  });
  version.applyRemovalPolicy(RemovalPolicy.RETAIN);
  const alias = new CfnAlias(stack,'LiveAlias',{name:'live',functionName:handler.ref,functionVersion:version.attrVersion});
  // Initial stage only: leave nothing that can route to the versioned function.
  // Do not use this stage as a rollback for an API that was previously opened.
  if (ingress === 'held') return stack;
  const api = auth.bindGameApi(alias.attrAliasArn);
  new CfnOutput(stack,'ApiOrigin',{value:api.apiEndpoint});
  return stack;
}

// No credentials, SDK networking, asset publishing, lookups, or deployment.
export function synthOfflineFixture(outputDir, ownerMode) {
  const app = new App({outdir:outputDir});
  const artifact = {
    bucket:'ipad-game-lambda-artifacts-111111111111-ap-northeast-1',
    objectVersion:'SynthOnlyFixture',
    sha256:createHash('sha256').update('synthetic-zip-descriptor-not-a-deployable-file').digest('hex'),
  };
  makeRuntimeCandidate(app,{
    mode:fixtureFlag, account:'111111111111', appOrigin:'https://release.example.invalid',
    domainPrefix:'fixture-ipad-auth', ownerMode,
    ...(ownerMode === 'opaque-greenfield' ? {opaquePreflight:fixtureProof} : {secretArn:secretFixture}),
    artifact,
  });
  return app.synth().getStackArtifact('IpadGameRuntimeCandidate').template;
}
