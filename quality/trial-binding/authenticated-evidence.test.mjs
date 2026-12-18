import {test} from 'vitest';
import assert from 'node:assert/strict';
import {evaluateAuthenticatedTrial} from './authenticated-evidence.mjs';

function fixture(){
 const site='synthetic-site',version='v46',commit='a'.repeat(40),deployment='deploy-46',readAt=20;
 const before={site,scope:'owner-only',revision:'r46',saved:46,updated:10,readAt:12};
 return [{want:{site,version,commit,catalogKey:'rpg-trial',require:'apple_safari_device'},
  before,after:{...before,readAt:25},version:{id:version,site,commit,deployment},
  deploy:{id:deployment,site,version,type:'publish',status:'succeeded',completedAt:13},
  live:{kind:'provider_current_pointer',site,version,commit,deployment,readAt},
  qa:{site,version,commit,level:'apple_safari_device',status:'pass',at:15,deployment},now:25},
 {source:'authenticated_sites_current_pointer',authorized:true,current:true,audienceVerified:true,
  audience:'owner-only',site,catalog:{key:'rpg-trial',site},observedAt:readAt,deploymentId:deployment,deployedAt:13}];
}
test('authenticated current pointer plus title/site mapping can pass; absent or payload-supplied authority cannot',()=>{
 const [s,a]=fixture();
 assert.equal(evaluateAuthenticatedTrial(s,a).allow,true);
 assert.equal(evaluateAuthenticatedTrial({...s,attestation:a}).reason,'live_authority_unverified');
 assert.equal(evaluateAuthenticatedTrial(s,{...a,authorized:false}).reason,'live_authority_unverified');
 assert.equal(evaluateAuthenticatedTrial(s,{...a,current:false}).reason,'live_authority_unverified');
});
test('wrong title or different attested observation cannot pass',()=>{
 const [s,a]=fixture();
 assert.equal(evaluateAuthenticatedTrial(s,{...a,observedAt:21}).reason,'live_authority_unverified');
 assert.equal(evaluateAuthenticatedTrial(s,{...a,audience:'public'}).reason,'live_authority_unverified');
 assert.equal(evaluateAuthenticatedTrial({...s,want:{...s.want,catalogKey:'other-3d'}},a).reason,'different_title');
});
test('served artifact is independent: approved cache-bypass and exact binding are both essential',()=>{
 const [s,a]=fixture();s.live.kind='approved_served_artifact';
 a.source='authenticated_served_artifact';a.cacheBypassed=true;a.exactBinding=true;
 assert.equal(evaluateAuthenticatedTrial(s,a).allow,true);
 assert.equal(evaluateAuthenticatedTrial(s,{...a,cacheBypassed:false}).reason,'live_authority_unverified');
 assert.equal(evaluateAuthenticatedTrial(s,{...a,exactBinding:false}).reason,'live_authority_unverified');
 assert.equal(evaluateAuthenticatedTrial(s,{...a,source:'authenticated_sites_current_pointer'}).reason,
  'live_authority_unverified');
});

test('physical levels require trusted deployment ID and finish timestamp separately',()=>{
 const [s,a]=fixture();
 assert.equal(evaluateAuthenticatedTrial(s,{...a,deployedAt:14}).reason,'deployment_authority_unverified');
 assert.equal(evaluateAuthenticatedTrial(s,{...a,deploymentId:'deploy-45'}).reason,'deployment_authority_unverified');
});
