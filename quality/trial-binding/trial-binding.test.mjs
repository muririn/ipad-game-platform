import {test} from 'vitest';
import assert from 'node:assert/strict';
import {evaluateTrial} from './trial-binding.mjs';
function input() {
 const commit='a'.repeat(40),site='test_private_site',version='version-47';
 const now=1000000;
 const before={site,revision:'observed-v47',scope:'owner-only',saved:47,updated:998000,readAt:999000};
 return {want:{site,version,commit,require:'apple_safari_device'},before,
  after:{...before,readAt:999900},version:{site,id:version,commit,deployment:'deploy-v47'},
  deploy:{id:'deploy-v47',site,version,type:'publish',status:'succeeded',completedAt:997000},
  live:{kind:'provider_current_pointer',site,version,commit,deployment:'deploy-v47',readAt:999500},
  qa:{site,version,commit,level:'apple_safari_device',status:'pass',at:998000,deployment:'deploy-v47'},now};
}
test('only exact version and the opted-in QA environment produces a bounded receipt',()=>{
 const i=input();i.qa.signedUrl='forbidden-field';i.live.cookie='forbidden-field';
 assert.deepEqual(evaluateTrial(i),{allow:true,reason:'matching_live_and_qa',site:i.want.site,version:i.want.version,checkedAt:i.now});
});
for(const [label,edit,reason] of [
 ['other site',i=>i.before.site='another-site','different_project'],
 ['changed audience',i=>i.after.scope='public','audience_not_verified'],
 ['saved 47 but active 46',i=>i.live.version='version-46','previous_or_other_live_version'],
 ['other deployment',i=>i.deploy.id='deploy-v46','deployment_binding_mismatch'],
 ['save only',i=>delete i.version.deployment,'saved_only'],
 ['failed',i=>i.deploy.status='failed','publish_failed'],
 ['still pending',i=>i.deploy.status='pending','publish_not_ready'],
 ['latest deployment guess',i=>i.live.kind='latest_successful_guess','live_version_unverified'],
 ['Chromium is not Safari',i=>i.qa.level='chromium_fixture','insufficient_or_other_qa'],
 ['Safari tab is not home screen',i=>i.want.require='ipad_home_screen_device','insufficient_or_other_qa'],
 ['other source passed QA',i=>i.qa.commit='b'.repeat(40),'insufficient_or_other_qa'],
 ['read race',i=>i.after.revision='observed-v48','changed_or_stale_read'],
 ['old QA claims future timestamp',i=>i.qa.at=i.now+1,'insufficient_or_other_qa'],
])test(label,()=>{const i=input();edit(i);assert.deepEqual(evaluateTrial(i),{allow:false,reason});});

test('physical QA must name current deployment, after authenticated publish time',()=>{
 for(const edit of [i=>i.qa.deployment='previous',i=>i.qa.at=i.deploy.completedAt-1,
   i=>delete i.deploy.completedAt,i=>i.deploy.completedAt=i.live.readAt+1]){
  const i=input();edit(i);assert.deepEqual(evaluateTrial(i),{allow:false,reason:'device_qa_not_on_live_deployment'});
 }
});
test('browser fixture QA can precede deploy and still counts as browser only',()=>{
 const i=input();i.want.require=i.qa.level='chromium_fixture';
 i.qa.at=i.deploy.completedAt-1;delete i.qa.deployment;
 assert.equal(evaluateTrial(i).allow,true);
});
test('metadata updated after read time rejects a temporally impossible provider response',()=>{
 for(const key of ['before','after']){
  const i=input();i[key].updated=i[key].readAt+1;
  assert.deepEqual(evaluateTrial(i),{allow:false,reason:'changed_or_stale_read'});
 }
});
