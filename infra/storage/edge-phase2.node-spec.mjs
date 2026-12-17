import process from 'node:process';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {test} from 'node:test';
import {App} from 'aws-cdk-lib';
import {makeStack} from './app.mjs';
import {apiRequestCode, callbackRequestCode, suspendedApiRequestCode, validatedGatewayHost} from './edge-phase2.mjs';

const host = 'a1b2c3d4e5.execute-api.ap-northeast-1.amazonaws.com';
const synth = opts => {
  const app = new App();
  const stack = makeStack(app,opts);
  return app.synth().getStackArtifact(stack.artifactId).template;
};
const byType = (t,type) => Object.entries(t.Resources).filter(([,res])=>res.Type===type);
const distribution = t => byType(t,'AWS::CloudFront::Distribution')[0][1].Properties.DistributionConfig;
const handle = (code,request) => runInNewContext(code+'\nhandler({request})',{request});

test('accept only a literal single regional Gateway DNS label; never expose bad inputs in errors',()=>{
  assert.equal(validatedGatewayHost(host),host);
  for(const bad of [null, {}, '', ' '+host, host+' ', host+'\n', 'HTTPS://'+host, 'https://'+host,
    'user@'+host, host+':443', host+'/', host+'/stage', host+'?v=x', host+'.', host+'.example.test',
    host.toUpperCase(), host.replace('ap-northeast-1','us-east-1'), 'd111.cloudfront.net',
    'a23456-up1.execute-api.ap-northeast-1.amazonaws.com', 'do-not-log-this']) {
    assert.throws(()=>validatedGatewayHost(bad),{name:'TypeError',message:'Expected an exact Tokyo API Gateway hostname'});
  }
  assert.throws(()=>makeStack(new App(),{apiRegionalHost:null}),{name:'TypeError'});
  assert.throws(()=>makeStack(new App(),{apiRegionalHost:host,callbackGuardOnly:true}),{name:'TypeError'});
});

test('phase 1 retains the existing single OAC origin, no custom errors/open fallback or edge resources',()=>{
  for(const freshProject of [false,true]) {
    const t=synth({freshProject});
    const cfg=distribution(t);
    for (const type of ['AWS::CloudFront::Distribution','AWS::S3::Bucket','AWS::DynamoDB::Table']) {
      assert.deepEqual(byType(t,type)[0][1].Properties.Tags,
        freshProject ? [{Key:'IpadGameBudgetScope',Value:'production'},{Key:'Project',Value:'ipad-game'}] : undefined);
    }
    assert.equal(cfg.Origins.length,1);
    assert(cfg.Origins[0].OriginAccessControlId);
    assert.equal(cfg.DefaultCacheBehavior.TargetOriginId,cfg.Origins[0].Id);
    assert.equal(cfg.CacheBehaviors,undefined);
    assert.equal(cfg.CustomErrorResponses,undefined);
    assert.equal(cfg.Logging,undefined);
    assert.equal(byType(t,'AWS::CloudFront::Function').length,0);
    assert.equal(byType(t,'AWS::CloudFront::ResponseHeadersPolicy').length,0);
  }
});

test('phase 2 preserves first-phase IDs/resources and permits only dedicated API and exact callback behaviors',()=>{
  for(const freshProject of [false,true]) {
    const before=synth({freshProject});
    const after=synth({freshProject,apiRegionalHost:host});
    const [id]=byType(before,'AWS::CloudFront::Distribution')[0];
    assert.equal(byType(after,'AWS::CloudFront::Distribution')[0][0],id);
    for(const [key,value] of Object.entries(before.Resources)) if (key!==id) assert.deepEqual(after.Resources[key],value,key);
    assert.deepEqual(Object.keys(after.Resources).filter(key=>!before.Resources[key]).map(key=>after.Resources[key].Type).sort(),
      ['AWS::CloudFront::Function','AWS::CloudFront::Function','AWS::CloudFront::ResponseHeadersPolicy']);
    assert.deepEqual(after.Outputs,before.Outputs);
    const cfg=distribution(after), old=distribution(before);
    assert.deepEqual(cfg.DefaultCacheBehavior,old.DefaultCacheBehavior);
    assert.equal(cfg.DefaultRootObject,'index.html');
    assert.equal(cfg.Logging,undefined);
    assert.equal(cfg.WebACLId,undefined);
    assert.deepEqual(cfg.Origins[0],old.Origins[0]);
    assert.equal(cfg.Origins.length,2);
    assert.equal(cfg.Origins[1].DomainName,host);
    assert.equal(cfg.Origins[1].OriginPath,undefined);
    assert.deepEqual(cfg.Origins[1].CustomOriginConfig,{OriginProtocolPolicy:'https-only',OriginSSLProtocols:['TLSv1.2']});
    assert.deepEqual(cfg.CacheBehaviors.map(b=>b.PathPattern),['/api/*','/auth/callback']);
    const [api,cb]=cfg.CacheBehaviors;
    assert.equal(api.TargetOriginId,cfg.Origins[1].Id);
    assert.equal(cb.TargetOriginId,cfg.Origins[0].Id);
    assert.deepEqual(api.AllowedMethods,['GET','HEAD','OPTIONS','PUT','PATCH','POST','DELETE']);
    assert.deepEqual(cb.AllowedMethods,['GET','HEAD']);
    assert.equal(api.OriginRequestPolicyId,'b689b0a8-53d0-40ab-baf2-68738e2966ac'); // all viewer headers except Host
    assert.equal(cb.OriginRequestPolicyId,undefined); // never forward OAuth query/headers/cookies to S3
    const [policyId, policy]=byType(after,'AWS::CloudFront::ResponseHeadersPolicy')[0];
    for(const behavior of [api,cb]) {
      assert.equal(behavior.ViewerProtocolPolicy,'https-only');
      assert.equal(behavior.CachePolicyId,'4135ea2d-6df8-44a3-9df3-4b5a84be39ad'); // caching disabled
      assert.deepEqual(behavior.ResponseHeadersPolicyId,{Ref:policyId});
      assert.equal(behavior.FunctionAssociations[0].EventType,'viewer-request');
    }
    const [{Properties:properties}]=[policy];
    const headers=properties.ResponseHeadersPolicyConfig;
    assert.deepEqual(headers.CustomHeadersConfig.Items,[{Header:'Cache-Control',Override:true,Value:'no-store'}]);
    assert.deepEqual(headers.SecurityHeadersConfig.ReferrerPolicy,{Override:true,ReferrerPolicy:'no-referrer'});
    assert.deepEqual(headers.SecurityHeadersConfig.FrameOptions,{Override:true,FrameOption:'DENY'});
    assert.equal(headers.CorsConfig,undefined);
    assert.deepEqual(cfg.CustomErrorResponses.map(x=>x.ErrorCode),
      [400,403,404,405,414,416,500,501,502,503,504]);
    assert(cfg.CustomErrorResponses.every(x=>x.ErrorCachingMinTTL===0 && x.ResponsePagePath===undefined && x.ResponseCode===undefined));
    const functions=byType(after,'AWS::CloudFront::Function');
    assert(functions.every(([,f])=>f.Properties.AutoPublish===true));
    assert.deepEqual(functions.map(([,f])=>f.Properties.Name).sort(),
      ['ipad-game-api-viewer-guard','ipad-game-callback-shell']);
    assert.equal(headers.Name,'ipad-game-authenticated-no-store');
  }
});

test('suspension preserves the exact callback guard and returns no-store 503 without any API origin',()=>{
  const active=synth({apiRegionalHost:host});
  const paused=synth({callbackGuardOnly:true});
  const cfg=distribution(paused);
  assert.equal(cfg.Origins.length,1);
  assert.deepEqual(cfg.CacheBehaviors[1],distribution(active).CacheBehaviors[1]);
  assert.deepEqual(byType(paused,'AWS::CloudFront::Function').map(([id])=>id),byType(active,'AWS::CloudFront::Function').map(([id])=>id));
  const guardId=cfg.CacheBehaviors[0].FunctionAssociations[0].FunctionARN['Fn::GetAtt'][0];
  assert.equal(paused.Resources[guardId].Properties.FunctionCode,suspendedApiRequestCode);
  assert.equal(cfg.CacheBehaviors[0].OriginRequestPolicyId,undefined);
  const resp=handle(suspendedApiRequestCode,{method:'POST',headers:{authorization:{value:'DO NOT REFLECT'}}});
  assert.equal(resp.statusCode,503);
  assert.equal(resp.headers['cache-control'].value,'no-store');
  assert(!JSON.stringify(resp).includes('DO NOT REFLECT'));
});

test('edge callback rewrites only exact GET/HEAD, drops all secret query/cookies from S3, never reflects nor redirects',()=>{
  for(const method of ['GET','HEAD']) {
    const req={method,uri:'/auth/callback',querystring:{code:{value:'FICTITIOUS-CODE'},state:{value:'STATE'}},
      cookies:{session:{value:'DUMMY'}}, headers:{}};
    const result=handle(callbackRequestCode,req);
    assert.equal(result.uri,'/index.html');
    assert.deepEqual(Object.keys(result.querystring),[]);
    assert.deepEqual(Object.keys(result.cookies),[]);
    assert(!JSON.stringify(result).includes('FICTITIOUS-CODE'));
  }
  for(const [uri,method] of [['/auth/callback/','GET'],['/AUTH/callback','GET'],['/auth/%63allback','GET'],['/auth/callback','POST']]) {
    const error=handle(callbackRequestCode,{uri,method,querystring:{code:{value:'NEVER-REFLECT'}}});
    assert.equal(error.statusCode,404);
    assert.equal(error.headers['cache-control'].value,'no-store');
    assert.equal(error.headers.location,undefined);
    assert(!JSON.stringify(error).includes('NEVER-REFLECT'));
  }
});

test('edge API preserves JWT/content type for only three verbs; rejects others without reaching origin',()=>{
  for(const method of ['GET','PUT','POST']) {
    const r={method,uri:'/api/games/breakout/save',querystring:{irrelevant:{value:'unused'}},cookies:{oops:{value:'fake'}},
      headers:{authorization:{value:'Bearer TEST'},'content-type':{value:'application/json'},referer:{value:'stripped'}}};
    const forward=handle(apiRequestCode,r);
    assert.equal(forward.uri,'/api/games/breakout/save');
    assert.equal(forward.headers.authorization.value,'Bearer TEST');
    assert.equal(forward.headers['content-type'].value,'application/json');
    assert(!forward.headers.referer);
    assert.deepEqual(Object.keys(forward.querystring),[]);
    assert.deepEqual(Object.keys(forward.cookies),[]);
  }
  for(const method of ['HEAD','OPTIONS','DELETE','PATCH','TRACE']) {
    const result=handle(apiRequestCode,{method});
    assert.equal(result.statusCode,405);
    assert.equal(result.headers.allow.value,'GET, PUT, POST');
    assert.equal(result.headers['cache-control'].value,'no-store');
  }
  for(const code of [apiRequestCode,callbackRequestCode]) {
    assert(!/\b(?:console|fetch|logging)\b/.test(code));
  }
});

if (process.env.LOCAL_PHASE1_SYNTH) {
  test('unchanged first-phase resource template against checkout baseline',()=>{
    assert.deepEqual(synth(),JSON.parse(readFileSync(process.env.LOCAL_PHASE1_SYNTH,'utf8')));
  });
}

test('protected artifact and data resources survive activation and suspension',()=>{
  const opts={freshProject:true,includeRuntimeArtifacts:true};
  const [base,live,paused]=[synth(opts),synth({...opts,apiRegionalHost:host}),synth({...opts,callbackGuardOnly:true})];
  assert.equal(byType(base,'AWS::S3::Bucket').length,2);
  assert.equal(byType(base,'AWS::S3::BucketPolicy').length,2);
  assert.equal(byType(base,'AWS::DynamoDB::Table').length,1);
  const [[id]]=byType(base,'AWS::CloudFront::Distribution');
  const liveCfg=distribution(live), pausedCfg=distribution(paused), baseCfg=distribution(base);
  const [api,callback]=liveCfg.CacheBehaviors;
  const guardId=api.FunctionAssociations[0].FunctionARN['Fn::GetAtt'][0];
  const callbackId=callback.FunctionAssociations[0].FunctionARN['Fn::GetAtt'][0];
  const headersId=api.ResponseHeadersPolicyId.Ref;
  const expectedEdgeIds=[guardId,callbackId,headersId].sort();
  const without=(t,excluded)=>Object.fromEntries(Object.entries(t.Resources).filter(([key])=>!excluded.includes(key)));
  for (const t of [live,paused]) {
    assert.equal(byType(t,'AWS::CloudFront::Distribution')[0][0],id);
    assert.deepEqual(Object.keys(t.Resources).filter(key=>!Object.hasOwn(base.Resources,key)).sort(),expectedEdgeIds);
    assert.deepEqual(without(t,[id,...expectedEdgeIds]),without(base,[id]));
    assert.deepEqual(t.Outputs,base.Outputs);
  }
  assert.deepEqual(without(paused,[id,guardId]),without(live,[id,guardId]));
  assert.deepEqual(paused.Resources[guardId],{
    ...live.Resources[guardId],
    Properties:{...live.Resources[guardId].Properties,FunctionCode:suspendedApiRequestCode},
  });
  const apiOrigin = liveCfg.Origins.find(origin=>origin.Id===api.TargetOriginId);
  assert.equal(apiOrigin.DomainName,host);
  assert.deepEqual(liveCfg.Origins,[...baseCfg.Origins,apiOrigin]);
  assert.deepEqual(pausedCfg.Origins,baseCfg.Origins);
  assert.equal(pausedCfg.CacheBehaviors[0].TargetOriginId,baseCfg.Origins[0].Id);
  assert.deepEqual(pausedCfg.CacheBehaviors[1],callback);
});
