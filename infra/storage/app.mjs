import {Stack, RemovalPolicy, BootstraplessSynthesizer, Duration, CfnOutput, Aws} from 'aws-cdk-lib';
import {Bucket, BlockPublicAccess, BucketEncryption, ObjectOwnership} from 'aws-cdk-lib/aws-s3';
import {Distribution, ViewerProtocolPolicy, CachePolicy} from 'aws-cdk-lib/aws-cloudfront';
import {S3BucketOrigin} from 'aws-cdk-lib/aws-cloudfront-origins';
import {CfnTable} from 'aws-cdk-lib/aws-dynamodb';

export function makeStack(app) {
  const stack = new Stack(app, 'IpadGameStorage', {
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
  const cdn = new Distribution(stack, 'Cdn', {
    defaultRootObject: 'index.html',
    defaultBehavior: {
      origin: S3BucketOrigin.withOriginAccessControl(web),
      viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      cachePolicy: CachePolicy.CACHING_DISABLED,
    },
  });
  const data = new CfnTable(stack, 'Data', {
    billingMode: 'PAY_PER_REQUEST',
    attributeDefinitions: [{attributeName:'PK',attributeType:'S'}, {attributeName:'SK',attributeType:'S'}],
    keySchema: [{attributeName:'PK',keyType:'HASH'}, {attributeName:'SK',keyType:'RANGE'}],
    onDemandThroughput: {maxReadRequestUnits: 100, maxWriteRequestUnits: 100},
    pointInTimeRecoverySpecification: {pointInTimeRecoveryEnabled: true},
    deletionProtectionEnabled: true,
  });
  data.applyRemovalPolicy(RemovalPolicy.RETAIN);
  new CfnOutput(stack, 'ReleaseBucket', {value: web.bucketName});
  new CfnOutput(stack, 'ReleaseDistributionId', {value: cdn.distributionId});
  new CfnOutput(stack, 'ReleaseUrl', {value: `https://${cdn.distributionDomainName}`});
  return stack;
}
