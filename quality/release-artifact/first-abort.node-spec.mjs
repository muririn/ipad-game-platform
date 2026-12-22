import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {URL,fileURLToPath} from 'node:url';
import process from 'node:process';
import {test} from 'node:test';
const cli=fileURLToPath(new URL('./first-abort.mjs',import.meta.url));
const fixture={
  Resources:{
    CloudFront:{Type:'AWS::CloudFront::Distribution',Properties:{DistributionConfig:{
      Enabled:true,Origins:[{Id:'static',S3OriginConfig:{},OriginAccessControlId:{Ref:'Oac'}}],
      DefaultCacheBehavior:{TargetOriginId:'static'},
    }}},
    Oac:{Type:'AWS::CloudFront::OriginAccessControl'},
    Table:{Type:'AWS::DynamoDB::Table',DeletionPolicy:'Retain'},
    Web:{Type:'AWS::S3::Bucket',DeletionPolicy:'Retain'},
    Zip:{Type:'AWS::S3::Bucket',DeletionPolicy:'Retain'},
  },
  Outputs:{StaticHost:{Value:{Ref:'CloudFront'}}},
};
test('first abort CLI changes one setting only, rejects uncertain scope and never overwrites',t=>{
  const dir=mkdtempSync(join(tmpdir(),'first-abort-spec-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const input=join(dir,'active.json'), evidence=join(dir,'evidence.json'), out=join(dir,'abort.json');
  const claims={schemaVersion:1,stack:'ipad-game-app-storage',region:'ap-northeast-1',firstRelease:true,runtimeIngressHeld:true};
  writeFileSync(evidence,JSON.stringify(claims));
  const run=(template=fixture, checksum) => {
    const bytes=JSON.stringify(template);
    writeFileSync(input,bytes);
    return spawnSync(process.execPath,[cli,input,checksum??createHash('sha256').update(bytes).digest('hex'),evidence,out],{encoding:'utf8'});
  };
  assert.notEqual(run(fixture,'0'.repeat(64)).status,0);
  assert.equal(existsSync(out),false);
  const withApi=JSON.parse(JSON.stringify(fixture));
  withApi.Resources.CloudFront.Properties.DistributionConfig.Origins.push({Id:'api'});
  assert.notEqual(run(withApi).status,0);
  for (const mutate of [
    config => { config.Origins[0].CustomOriginConfig={OriginProtocolPolicy:'https-only'}; },
    config => { config.OriginGroups={Quantity:1,Items:[{Id:'linked'}]}; },
    config => { config.DefaultCacheBehavior.FunctionAssociations=[{EventType:'viewer-request'}]; },
    config => { config.DefaultCacheBehavior.LambdaFunctionAssociations=[{EventType:'origin-request'}]; },
  ]) {
    const ambiguous=JSON.parse(JSON.stringify(fixture));
    mutate(ambiguous.Resources.CloudFront.Properties.DistributionConfig);
    const attempt=run(ambiguous);
    assert.notEqual(attempt.status,0);
    assert.match(attempt.stderr,/expected one enabled private static-only origin/);
    assert.equal(existsSync(out),false);
  }
  writeFileSync(evidence,JSON.stringify({...claims,runtimeIngressHeld:false}));
  assert.notEqual(run().status,0);
  assert.equal(existsSync(out),false);
  writeFileSync(evidence,JSON.stringify(claims));
  assert.equal(run().status,0);
  const expected=JSON.parse(JSON.stringify(fixture));
  expected.Resources.CloudFront.Properties.DistributionConfig.Enabled=false;
  assert.deepEqual(JSON.parse(readFileSync(out,'utf8')),expected);
  assert.notEqual(run().status,0);
  assert.deepEqual(JSON.parse(readFileSync(out,'utf8')),expected);
});
