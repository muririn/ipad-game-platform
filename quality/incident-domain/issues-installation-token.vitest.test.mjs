import assert from 'node:assert/strict';
import {test} from 'vitest';
import {createInstallationTokenAdapter} from './issues-installation-token.mjs';

const fixture=({install={},grant={},scope={},credentials,transportFailure=false}={})=>{
 const stamp=Date.parse('2026-12-17T00:00:00Z'), calls=[];
 const repo={id:1499292716,full_name:'muririn/ipad-game-platform',private:true};
 const fake='simulated-do-not-use';
 const defaults={appId:7,issuer:'7',installationId:77,now:()=>stamp,getAppCredential:credentials??(async()=>fake),transport:async (request)=>{
  calls.push(request);
  if(transportFailure)throw Error(fake);
  if(request.path.endsWith('/installation'))return {id:77,app_id:7,...install};
  if(request.method==='POST')return {token:fake,expires_at:new Date(stamp+1800000).toISOString(),permissions:{issues:'write',metadata:'read'},repository_selection:'selected',...grant};
  return {total_count:1,repositories:[repo],...scope};
 }};
 return {defaults,calls,fake,issue:createInstallationTokenAdapter(defaults)};
};

test('pins issuer, app installation and exact private repository, issues write for one ID',async()=>{
 const {issue,calls,fake}=fixture();
 assert.deepEqual(await issue(),{token:fake,expiresAt:'2026-12-17T00:30:00.000Z'});
 assert.deepEqual(calls.map(x=>[x.method,x.path]),[
  ['GET','/repos/muririn/ipad-game-platform/installation'],['POST','/app/installations/77/access_tokens'],['GET','/installation/repositories?per_page=2']]);
 assert.deepEqual(calls[1].body,{repository_ids:[1499292716],permissions:{issues:'write'}});
 const pinned=fixture(); await createInstallationTokenAdapter({...pinned.defaults,repositoryId:9})(); assert.deepEqual(pinned.calls[1].body.repository_ids,[1499292716]);
});

test('rejects wrong issuer/installation before mint attempt',async()=>{
 const {defaults,calls,issue}=fixture({install:{app_id:6}});
 assert.throws(()=>createInstallationTokenAdapter({...defaults,issuer:'other'}),/^Error: INVALID_PIN$/);
 await assert.rejects(issue(),/^Error: INSTALLATION_MISMATCH$/);
 assert.equal(calls.length,1);
});

test('refuses broadened or public grants, unknown permissions, expired token',async()=>{
 for(const grant of [{repository_selection:'all'},{permissions:{issues:'write',contents:'read'}},{expires_at:'2025-12-17T00:00:00Z'}])await assert.rejects(fixture({grant}).issue(),/TOKEN_/);
 for(const scope of [{total_count:2},{repositories:[{id:1499292716,full_name:'muririn/ipad-game-platform',private:false}]},{repositories:[{id:9,full_name:'different/repo',private:true}]}])await assert.rejects(fixture({scope}).issue(),/REPOSITORY_MISMATCH/);
});

test('never leaks transport/credentials provider messages',async()=>{
 await assert.rejects(fixture({transportFailure:true}).issue(),/^Error: TRANSPORT_FAILED$/);
 await assert.rejects(fixture({credentials:async()=>{throw Error('fake sensitive transport output');}}).issue(),/^Error: APP_CREDENTIAL_UNAVAILABLE$/);
});
