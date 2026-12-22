import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import process from 'node:process';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const hash = input => createHash('sha256').update(input).digest('hex');

export function stageFirstAbort({input, expectedHash, evidence}) {
  if (!/^[0-9a-f]{64}$/.test(expectedHash) || hash(input)!==expectedHash) throw new Error('HOLD: template checksum mismatch');
  if (evidence?.schemaVersion!==1 || evidence?.stack!=='ipad-game-app-storage' ||
      evidence?.region!=='ap-northeast-1' || evidence?.firstRelease!==true ||
      evidence?.runtimeIngressHeld!==true) throw new Error('HOLD: first static release with held runtime required');
  const current=JSON.parse(input);
  const allowed=['AWS::S3::Bucket','AWS::S3::BucketPolicy','AWS::DynamoDB::Table',
    'AWS::CloudFront::Distribution','AWS::CloudFront::OriginAccessControl'];
  const resources=Object.entries(current.Resources ?? {});
  if (!resources.length || resources.some(([,r])=>!allowed.includes(r.Type))) throw new Error('HOLD: outside static storage stack');
  const cdns=resources.filter(([,r])=>r.Type==='AWS::CloudFront::Distribution');
  const cfg=cdns[0]?.[1].Properties?.DistributionConfig;
  const origin=cfg?.Origins?.[0];
  const emptyOrAbsent = value => value === undefined || (Array.isArray(value) && value.length === 0);
  if (cdns.length!==1 || cfg?.Enabled!==true || !Array.isArray(cfg.Origins) || cfg.Origins.length!==1 ||
      !origin?.OriginAccessControlId || !origin.S3OriginConfig || origin.CustomOriginConfig!==undefined ||
      origin.VpcOriginConfig!==undefined || cfg.OriginGroups!==undefined ||
      !emptyOrAbsent(cfg.CacheBehaviors) || !emptyOrAbsent(cfg.Aliases) ||
      !emptyOrAbsent(cfg.DefaultCacheBehavior?.FunctionAssociations) ||
      !emptyOrAbsent(cfg.DefaultCacheBehavior?.LambdaFunctionAssociations) ||
      cfg.DefaultCacheBehavior?.TargetOriginId!==origin.Id) throw new Error('HOLD: expected one enabled private static-only origin');
  cfg.Enabled=false;
  return JSON.stringify(current,null,2)+'\n';
}

function main(args) {
  if(args.length!==4) throw new Error('Usage: node first-abort.mjs <current-template> <expected-sha256> <first-release-evidence.json> <new-output>');
  const [input,expectedHash,evidenceFile,output]=args;
  const bytes=stageFirstAbort({input:readFileSync(input),expectedHash,evidence:JSON.parse(readFileSync(evidenceFile,'utf8'))});
  writeFileSync(output,bytes,{flag:'wx',mode:0o600});
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) main(process.argv.slice(2));
