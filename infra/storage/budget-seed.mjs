import process from 'node:process';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {App,BootstraplessSynthesizer,RemovalPolicy,Stack} from 'aws-cdk-lib';
import {BlockPublicAccess,Bucket,BucketEncryption,ObjectOwnership} from 'aws-cdk-lib/aws-s3';
import {tagGameBilling} from './budget-scope.mjs';

export function makeBudgetTagSeed(app) {
  const stack = new Stack(app,'IpadGameBudgetTagSeed',{
    stackName:'ipad-game-budget-tag-seed',env:{region:'ap-northeast-1'},
    synthesizer:new BootstraplessSynthesizer(),
    description:'Empty private bucket for registering the dedicated billing tag; do not upload data',
  });
  const bucket = new Bucket(stack,'EmptyRegistrationBucket',{
    blockPublicAccess:BlockPublicAccess.BLOCK_ALL, encryption:BucketEncryption.S3_MANAGED,
    objectOwnership:ObjectOwnership.BUCKET_OWNER_ENFORCED, enforceSSL:true,
    removalPolicy:RemovalPolicy.RETAIN,
  });
  bucket.policy?.applyRemovalPolicy(RemovalPolicy.RETAIN);
  tagGameBilling(bucket);
  return stack;
}

export function synthBudgetTagSeed(args = process.argv.slice(2)) {
  if (args.length !== 0) throw new Error('No synthesis arguments are supported');
  const app = new App({outdir:'cdk.budget-tag-seed.out',analyticsReporting:false});
  makeBudgetTagSeed(app);
  return app.synth();
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) synthBudgetTagSeed();
