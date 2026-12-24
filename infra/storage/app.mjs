import {Stack, RemovalPolicy, BootstraplessSynthesizer, Duration, CfnOutput, Aws} from 'aws-cdk-lib';
import {Bucket, BlockPublicAccess, BucketEncryption, ObjectOwnership} from 'aws-cdk-lib/aws-s3';
import {Distribution, ViewerProtocolPolicy, CachePolicy} from 'aws-cdk-lib/aws-cloudfront';
import {S3BucketOrigin} from 'aws-cdk-lib/aws-cloudfront-origins';
import {CfnTable} from 'aws-cdk-lib/aws-dynamodb';
import {tagGameBilling} from './budget-scope.mjs';
import {attachAuthenticatedEdge, noCacheOriginErrors, validatedGatewayHost} from './edge-phase2.mjs';

// Default keeps the original stack/table identity. Opt in only for verified greenfield installs.
export function makeStack(app, {freshProject = false, apiRegionalHost, callbackGuardOnly = false, includeRuntimeArtifacts = false, holdFirstIngress = false, heldRuntimeArtifacts = false} = {}) {
  if (typeof callbackGuardOnly !== 'boolean' || (callbackGuardOnly && apiRegionalHost !== undefined)) {
    throw new TypeError('Conflicting edge phase options');
  }
  const authenticatedEdge = apiRegionalHost !== undefined || callbackGuardOnly;
  if (apiRegionalHost !== undefined) validatedGatewayHost(apiRegionalHost);
  if (typeof freshProject !== 'boolean') throw new TypeError('freshProject must be boolean');
  if (typeof includeRuntimeArtifacts !== 'boolean' || (includeRuntimeArtifacts && !freshProject)) {
    throw new TypeError('Runtime artifacts require the named project storage stack');
  }
  if (typeof holdFirstIngress !== 'boolean' || (holdFirstIngress && (!freshProject || authenticatedEdge || includeRuntimeArtifacts))) {
    throw new TypeError('Held ingress is limited to new standalone storage');
  }
  if (typeof heldRuntimeArtifacts !== 'boolean' || (heldRuntimeArtifacts && !holdFirstIngress)) {
    throw new TypeError('Held runtime artifacts require the held ingress phase');
  }
  const stack = new Stack(app, 'IpadGameStorage', {
    ...(freshProject ? {stackName: 'ipad-game-app-storage'} : {}),
    env: {region: 'ap-northeast-1'}, synthesizer: new BootstraplessSynthesizer(),
  });
  const web = new Bucket(stack, 'Web', {
    bucketName: `ipad-game-web-${Aws.ACCOUNT_ID}-${Aws.REGION}`,
    blockPublicAccess: BlockPublicAccess.BLOCK_ALL, encryption: BucketEncryption.S3_MANAGED,
    enforceSSL: true, versioned: true, objectOwnership: ObjectOwnership.BUCKET_OWNER_ENFORCED,
    removalPolicy: RemovalPolicy.RETAIN,
    // This bucket stores release artifacts only. Never put user data here.
    lifecycleRules: [{
      id: 'ExpirePreviouslyServedArtifactVersions',
      noncurrentVersionExpiration: Duration.days(30),
      abortIncompleteMultipartUploadAfter: Duration.days(7),
    }],
  });
  const staticOrigin = S3BucketOrigin.withOriginAccessControl(web);
  const cdn = new Distribution(stack, 'Cdn', {
    defaultRootObject: 'index.html',
    ...(holdFirstIngress ? {enabled:false} : {}),
    ...(authenticatedEdge ? {errorResponses:noCacheOriginErrors()} : {}),
    defaultBehavior: {
      origin: staticOrigin,
      viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      cachePolicy: CachePolicy.CACHING_DISABLED,
    },
  });
  if (freshProject) tagGameBilling(cdn);
  if (authenticatedEdge) attachAuthenticatedEdge(stack, cdn, staticOrigin, apiRegionalHost);
  const data = new CfnTable(stack, 'Data', {
    ...(freshProject ? {tableName: 'ipad-game-data'} : {}),
    billingMode: 'PAY_PER_REQUEST',
    attributeDefinitions: ['PK', 'SK', 'RankPK', 'RankSK'].map(attributeName =>
      ({attributeName, attributeType: 'S'})),
    globalSecondaryIndexes: [{
      indexName: 'ScoreRankingV1',
      keySchema: [{attributeName:'RankPK',keyType:'HASH'}, {attributeName:'RankSK',keyType:'RANGE'}],
      projection: {projectionType:'INCLUDE', nonKeyAttributes:['displayName','publicScore']},
      onDemandThroughput: {maxReadRequestUnits: 20, maxWriteRequestUnits: 20},
    }],
    keySchema: [{attributeName:'PK',keyType:'HASH'}, {attributeName:'SK',keyType:'RANGE'}],
    onDemandThroughput: {maxReadRequestUnits: 100, maxWriteRequestUnits: 100},
    pointInTimeRecoverySpecification: {pointInTimeRecoveryEnabled: true},
    deletionProtectionEnabled: true,
  });
  data.applyRemovalPolicy(RemovalPolicy.RETAIN);
  if (freshProject) {
    tagGameBilling(web);
    tagGameBilling(data);
  }
  new CfnOutput(stack, 'ReleaseBucket', {value: web.bucketName});
  new CfnOutput(stack, 'ReleaseDistributionId', {value: cdn.distributionId});
  if (holdFirstIngress) new CfnOutput(stack, 'HeldDistributionHostname', {value:cdn.distributionDomainName});
  else new CfnOutput(stack, 'ReleaseUrl', {value: `https://${cdn.distributionDomainName}`});
  if (includeRuntimeArtifacts || heldRuntimeArtifacts) {
    const artifacts = new Bucket(stack, 'RuntimeArtifacts', {
      bucketName: `ipad-game-lambda-artifacts-${Aws.ACCOUNT_ID}-ap-northeast-1`,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL, encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true, versioned: true, objectOwnership: ObjectOwnership.BUCKET_OWNER_ENFORCED,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    tagGameBilling(artifacts);
    artifacts.policy?.applyRemovalPolicy(RemovalPolicy.RETAIN);
  }
  return stack;
}
