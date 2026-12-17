import process from 'node:process';
import { log } from 'node:console';
import {createHash} from 'node:crypto';
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {App} from 'aws-cdk-lib';
import {makeStack} from './app.mjs';
import {budgetTagKey,budgetTagValue} from './budget-scope.mjs';

const stackName = 'ipad-game-app-storage';
const region = 'ap-northeast-1';
const expected = {
  Cdn9963B1AD:'AWS::CloudFront::Distribution',
  CdnOrigin1S3OriginAccessControl6AC0AEFC:'AWS::CloudFront::OriginAccessControl',
  Data:'AWS::DynamoDB::Table',
  Web3C8945DB:'AWS::S3::Bucket',
  WebPolicy83ABEB90:'AWS::S3::BucketPolicy',
};
const scopeTags = [{Key:budgetTagKey,Value:budgetTagValue},{Key:'Project',Value:'ipad-game'}];
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value==='object') {
    return Object.fromEntries(Object.keys(value).sort().map(key=>[key,ordered(value[key])]));
  }
  return value;
}

export function verifyFreshStorage(template, target) {
  const require = condition=>{if(!condition) throw new Error('Unexpected first storage release scope');};
  require(target?.stackName===stackName && target?.region===region);
  require(isDeepStrictEqual(Object.keys(template).sort(),['Outputs','Resources']));
  const resources=template.Resources, web=resources.Web3C8945DB, data=resources.Data, cdn=resources.Cdn9963B1AD;
  require(isDeepStrictEqual(Object.fromEntries(Object.entries(resources).map(([k,v])=>[k,v.Type])),expected));
  for (const resource of [web,data,cdn]) {
    require(isDeepStrictEqual(resource.Properties?.Tags,scopeTags));
  }
  for (const resource of [web,data]) {
    require(resource.DeletionPolicy==='Retain' && resource.UpdateReplacePolicy==='Retain');
  }
  const p=data.Properties, g=p.GlobalSecondaryIndexes;
  const cap=(obj,r,w)=>obj?.MaxReadRequestUnits===r && obj?.MaxWriteRequestUnits===w;
  require(p.TableName==='ipad-game-data' && p.BillingMode==='PAY_PER_REQUEST' && p.DeletionProtectionEnabled===true &&
    p.PointInTimeRecoverySpecification?.PointInTimeRecoveryEnabled===true && cap(p.OnDemandThroughput,100,100));
  require(g?.length===1 && g[0].IndexName==='ScoreRankingV1' && cap(g[0].OnDemandThroughput,20,20));
  require(Object.keys(web.Properties.PublicAccessBlockConfiguration).length===4 &&
    Object.values(web.Properties.PublicAccessBlockConfiguration).every(val=>val===true));
  require(web.Properties.VersioningConfiguration?.Status==='Enabled');
  const edge=cdn.Properties.DistributionConfig;
  require(edge.Enabled===false && isDeepStrictEqual(Object.keys(template.Outputs).sort(),
    ['HeldDistributionHostname','ReleaseBucket','ReleaseDistributionId']));
  require(edge.Origins?.length===1 && !edge.CacheBehaviors && !edge.WebACLId && !edge.Logging &&
    !edge.CustomErrorResponses && edge.DefaultCacheBehavior?.ViewerProtocolPolicy==='redirect-to-https');
}

export function buildFirstStorageArtifact() {
  const temporary=mkdtempSync(join(tmpdir(),'ipad-storage-assembly-'));
  try {
    const app=new App({outdir:temporary,analyticsReporting:false});
    const stack=makeStack(app,{freshProject:true,holdFirstIngress:true});
    const template=app.synth().getStackArtifact(stack.artifactId).template;
    verifyFreshStorage(template,{stackName:stack.stackName,region:stack.region});
    const bytes=JSON.stringify(ordered(template),null,2)+'\n';
    const manifest={schemaVersion:1,stackName,region,templateFile:'storage.template.json',templateSha256:sha256(bytes),
      operation:'candidate-only',ingress:'held',awsExecuted:false};
    return {bytes,manifest};
  } finally {rmSync(temporary,{recursive:true,force:true});}
}

export function writeFirstStorageArtifact(dir) {
  const {bytes,manifest}=buildFirstStorageArtifact();
  mkdirSync(dir,{mode:0o700});
  writeFileSync(join(dir,manifest.templateFile),bytes,{flag:'wx',mode:0o600});
  writeFileSync(join(dir,'storage.manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600});
  return manifest;
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.length!==3) throw new Error('Usage: node first-release.mjs <new output directory>');
  const m=writeFirstStorageArtifact(resolve(process.argv[2]));
  log(m.stackName,m.region,m.templateSha256,'offline candidate only');
}
