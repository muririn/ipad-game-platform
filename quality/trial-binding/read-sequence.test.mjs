import assert from 'node:assert/strict';
import {test} from 'vitest';
import {readTrialSequence as read} from './read-sequence.mjs';
const t=1766077200000,site='site-akiseat-fixture',id='p47',catalogKey='akiseat-rpg',
version='v47',commit='a'.repeat(40),require='apple_safari_device';
function scenario(){
 const input={site,catalogKey,version,commit,require};
 const scope={site,scope:'owner-only',saved:47,revision:'r47',updated:t-1};
 const data={
  before:{...scope,readAt:t},version:{site,id:version,commit,deployment:id,readAt:t+10},
  deploy:{site,version,id,type:'publish',status:'succeeded',completedAt:t-1000,readAt:t+20},
  live:{site,version,commit,kind:'provider_current_pointer',deployment:id,readAt:t+30},
  after:{...scope,readAt:t+40},qa:{site,version,commit,level:require,status:'pass',at:t+35,deployment:id,readAt:t+50}
 };
 const events=[], counts={};
 const options={registry:new Map([[catalogKey,site]]),clock:()=>t+60,
  read:(name)=>{events.push(name);counts[name]=(counts[name]??0)+1;
    if(counts[name]>1&&name==='live')return {...data.live,readAt:t+55};
    if(counts[name]>1&&name==='after')return {...data.after,readAt:t+59};
    return data[name];},
  attestLive:(_scope,observation)=>{events.push('authority');return {site,authorized:true,audienceVerified:true,audience:'owner-only',
    source:'authenticated_sites_current_pointer',current:true,observedAt:observation.readAt,catalog:{key:catalogKey,site},
    deploymentId:id,deployedAt:t-1000}}
 };
 return {input,data,events,options};
}
const all=['before','version','deploy','live','authority','after','qa'];
const cases=[
 ['valid',()=>{},[...all,'live','authority','after'],'matching_live_and_qa'],
 ['registry must be a genuine Map',x=>x.options.registry={get:()=>site},[],'read_scope_unverified'],
 ['malformed registered site still has zero calls',x=>{x.input.site='https://example.test';x.options.registry.set(catalogKey,x.input.site)},[],'read_scope_unverified'],
 ['numeric version must not be coerced',x=>x.input.version=47,[],'read_scope_unverified'],
 ['unknown QA intent enum',x=>x.input.require='real_maybe',[],'read_scope_unverified'],
 ['absent first readAt blocks version',x=>delete x.data.before.readAt,['before'],'read_evidence_unavailable'],
 ['stale first receipt blocks version',x=>x.data.before.readAt=t-121000,['before'],'read_evidence_unavailable'],
 ['future version time blocks deploy',x=>x.data.version.readAt=t+61,['before','version'],'read_evidence_unavailable'],
 ['version time cannot regress',x=>x.data.version.readAt=t-1,['before','version'],'read_evidence_unavailable'],
 ['deploy integer readAt mandatory',x=>x.data.deploy.readAt=t+20.5,['before','version','deploy'],'read_evidence_unavailable'],
 ['unknown deployment enum cannot read live',x=>x.data.deploy.status='maybe',['before','version','deploy'],'read_evidence_unavailable'],
 ['live kind cannot obtain attestation',x=>x.data.live.kind='cached_document',['before','version','deploy','live'],'live_version_unverified'],
 ['missing after time blocks QA',x=>delete x.data.after.readAt,all.slice(0,-1),'read_evidence_unavailable'],
 ['QA play cannot be after its evidence read',x=>x.data.qa.at=t+55,all,'read_evidence_unavailable'],
 ['aborted zero calls',x=>{const c=new globalThis.AbortController();c.abort();x.options.signal=c.signal},[],'read_evidence_unavailable']
];
for(const [name,change,order,reason] of cases)test(name,async()=>{
 const x=scenario();change(x);
 const y=await read(x.input,x.options);assert.equal(y.reason,reason);assert.deepEqual(x.events,order);
 if(reason!=='matching_live_and_qa')assert.deepEqual(y,{allow:false,reason});
});

test('one total deadline denies a read that ignores cancellation, even with no host signal',async()=>{
 const x=scenario();x.options.timeoutMs=30;
 const old=x.options.read;
 let late;
 x.options.read=(name,scope,signal)=>{
  if(name!=='live')return old(name);
  x.events.push(name);
  assert.equal(signal.aborted,false);
  return new Promise(resolve=>late=()=>resolve(x.data.live));
 };
 const y=await read(x.input,x.options);
 assert.deepEqual(y,{allow:false,reason:'read_evidence_unavailable'});
 late();
 await new Promise(resolve=>globalThis.setTimeout(resolve,0));
 assert.deepEqual(x.events,['before','version','deploy','live']);
});
test('the same total deadline also bounds proof and never reaches after or QA',async()=>{
 const x=scenario();x.options.timeoutMs=30;
 let late;
 x.options.attestLive=(scope,live,signal)=>{
  x.events.push('authority');return new Promise(resolve=>late=()=>resolve(Boolean(signal.aborted)));
 };
 assert.deepEqual(await read(x.input,x.options),{allow:false,reason:'read_evidence_unavailable'});
 late();
 await new Promise(resolve=>globalThis.setTimeout(resolve,0));
 assert.deepEqual(x.events,all.slice(0,5));
});
test('invalid deadline configuration does not start reading',async()=>{
 const x=scenario();x.options.timeoutMs=5001;
 assert.equal((await read(x.input,x.options)).allow,false);
 assert.deepEqual(x.events,[]);
});

test('keeps the observed current flag before the after read can rewrite proof',async()=>{
 const x=scenario(),oldRead=x.options.read,oldAttest=x.options.attestLive;
 let proof;
 x.options.attestLive=(...args)=>{proof=oldAttest(...args);proof.current=false;return proof;};
 x.options.read=(name)=>{
  if(name==='after')proof.current=true;
  return oldRead(name);
 };
 assert.deepEqual(await read(x.input,x.options),{allow:false,reason:'live_authority_unverified'});
 assert.deepEqual(x.events,all);
});
test('keeps the observed nested catalog before QA can rewrite proof',async()=>{
 const x=scenario(),oldRead=x.options.read,oldAttest=x.options.attestLive;
 let proof;
 x.options.attestLive=(...args)=>{proof=oldAttest(...args);proof.catalog.key='wrong-title';return proof;};
 x.options.read=(name)=>{
  if(name==='qa')proof.catalog.key=catalogKey;
  return oldRead(name);
 };
 assert.deepEqual(await read(x.input,x.options),{allow:false,reason:'different_title'});
 assert.deepEqual(x.events,all);
});

test('a publication switch during exact QA holds despite unchanged saved metadata',async()=>{
 const x=scenario(), original=x.options.read;
 let changed=false;
 x.options.read=(name,...scope)=>{
  const result=original(name,...scope);
  if(name==='qa')changed=true;
  return name==='live'&&changed?{...result,deployment:'p48',version:'v48',commit:'b'.repeat(40)}:result;
 };
 assert.deepEqual(await read(x.input,x.options),{allow:false,reason:'previous_or_other_live_version'});
 assert.deepEqual(x.events,[...all,'live']);
});
test('replayed observation timestamp cannot attest present delivery',async()=>{
 const x=scenario(), original=x.options.read;
 x.options.read=(name,...scope)=>{
  const result=original(name,...scope);
  return name==='live'&&x.events.includes('qa')?{...result,readAt:x.data.qa.readAt}:result;
 };
 assert.deepEqual(await read(x.input,x.options),{allow:false,reason:'live_version_unverified'});
 assert.deepEqual(x.events,[...all,'live']);
});
test('final provider proof must attest the fresh read timestamp and same scope',async()=>{
 const x=scenario(), original=x.options.attestLive;
 x.options.attestLive=(scope,live)=>{
  assert.deepEqual(scope,{site,version,catalogKey});
  return {...original(scope,live),observedAt:t+30};
 };
 assert.deepEqual(await read(x.input,x.options),{allow:false,reason:'live_authority_unverified'});
 assert.deepEqual(x.events,[...all,'live','authority','after']);
});
