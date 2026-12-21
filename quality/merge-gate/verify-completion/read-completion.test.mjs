import {test} from 'vitest';
import assert from 'node:assert/strict';
import {evaluate,evaluateObserved,latestExactVerify,makeReader,mergeChanges,parseReceipt,upstreamBinding} from './read-completion.mjs';
const a='a'.repeat(40),b='b'.repeat(40),c='c'.repeat(40),d='8b137891791fe96927ad78e64b0aad7bded08bdc';
const receipt={schema:'ipad-game.verify-pr-checkout.v1',repoId:1499292716,pr:223,run:12,attempt:3,base:a,head:b,testedMerge:c};
const record='2026-12-18T16:00:00.00000Z VERIFY_PR_CHECKOUT_V1 '+JSON.stringify(receipt);
const file=(path,sha,mode='100644')=>({path,sha,mode,type:'blob'});
const meta={id:1499292716,full_name:'muririn/ipad-game-platform',private:true,owner:{id:51231871}};
const path='.github/workflows/verify.yml',doc='docs/PROJECT_BOARD.md';
const tree=(changed,other=[])=>({sha:changed,truncated:false,tree:[file(path,d),file(doc,changed),...other]});
const base='/repos/muririn/ipad-game-platform';
test('receipt accepts exact source format only',()=>{
 assert.deepEqual(parseReceipt(record),receipt);
 for(const bad of ['not a log',record+'\n'+record,record.replace('"run":12','"run":10,"run":12'),record+' suffix','x'.repeat(1048577)])
  assert.throws(()=>parseReceipt(bad));
});
test('receipt rejects a second attempt marker on the same line',()=>{
 const conflicting='VERIFY_PR_CHECKOUT_V1 '+JSON.stringify({...receipt,attempt:2});
 assert.throws(()=>parseReceipt(record+conflicting), /incomplete evidence/);
});
test('tested tree refuses executable mode, new workflow, truncated or duplicate path',()=>{
 const old=tree(a);
 assert.equal(mergeChanges(old,tree(b)).files[0].path,doc);
 assert.throws(()=>mergeChanges(old,{truncated:true,tree:[]}));
 assert.throws(()=>mergeChanges(old,{sha:b,truncated:false,tree:[file(path,b),file(doc,a)]}));
 assert.throws(()=>mergeChanges(old,tree(b,[file('package-lock.json',a)])));
 assert.throws(()=>mergeChanges(old,tree(b,[file(doc,b)])));
 assert.throws(()=>mergeChanges(old,{sha:b,truncated:false,tree:[file(path,d),file(doc,b,'100755')]}));
});
test('log download follows one presigned host with no forwarded credential and rejects others',async()=>{
 const tokens=[];
 const read=makeReader('dummy-abcdefghijklmnopqrstuvwxyz',async (url,r)=>{
  tokens.push(r.headers.authorization);
  return url.startsWith('https://api.github.com/')?
   new globalThis.Response(null,{status:302,headers:{location:'https://actions123.blob.core.windows.net/log?signature=opaque'}}):
   new globalThis.Response(record);
 });
 assert.equal(await read.log(77),record);
 assert.deepEqual(tokens,['Bearer dummy-abcdefghijklmnopqrstuvwxyz',undefined]);
 const refuse=makeReader('dummy-abcdefghijklmnopqrstuvwxyz',async()=>new globalThis.Response(null,{status:302,headers:{location:'https://wrong.invalid/log'}}));
 await assert.rejects(refuse.log(77));
});
test('a complete immutable snapshot is dry-run only; stale main and incomplete latest runs stop',async()=>{
 const trigger={action:'completed',repository:meta,workflow_run:{id:12,workflow_id:456588732,run_attempt:3,event:'pull_request'}};
 const main={ref:'refs/heads/main',object:{sha:a}};
 const run={id:12,run_number:101,run_attempt:3,head_sha:b,repository:meta,head_repository:meta,
   workflow_id:456588732,event:'pull_request',path,status:'completed',conclusion:'success'};
 const pr={number:223,changed_files:1,user:{id:51231871,type:'User'},author_association:'OWNER',state:'open',draft:false,merged:false,mergeable:true,
   mergeable_state:'clean',head:{repo:meta,sha:b,ref:'issue-220'},base:{repo:meta,sha:a,ref:'main'},merge_commit_sha:c};
 const jobs=['Local checks','Record tested PR merge binding'].map((name,i)=>({id:70+i,name,run_id:12,run_attempt:3,head_sha:b,status:'completed',conclusion:'success'}));
 const rootTree='1'.repeat(40),changeTree='2'.repeat(40);
 const data=new Map([
  ['/git/ref/heads/main',main], ['/actions/runs/12',run],
  ['/actions/runs/12/attempts/3/jobs?per_page=100',{jobs,total_count:2}],
  ['/pulls/223',pr],
  ['/git/commits/'+a,{sha:a,tree:{sha:rootTree}}],
  ['/git/commits/'+b,{sha:b,tree:{sha:changeTree}}],
  ['/git/commits/'+c,{sha:c,tree:{sha:changeTree},parents:[{sha:a},{sha:b}]}],
  ['/git/trees/'+rootTree+'?recursive=1',{...tree(a),sha:rootTree}],
  ['/git/trees/'+changeTree+'?recursive=1',{...tree(b),sha:changeTree}],
  ['/git/blobs/'+d,{sha:d,encoding:'base64',size:1,content:'Cg=='}],
  ['/actions/workflows/456588732/runs?event=pull_request&head_sha='+b+'&per_page=100',{total_count:2,workflow_runs:[{...run,id:11,run_number:100},run]}],
 ]);
 const client={json:p=>{assert.ok(data.has(p.slice(base.length)),p);return data.get(p.slice(base.length));},
   log:id=>{assert.equal(id,71);return record;}};
 const assertStage=async(stage,override)=>assert.deepEqual(
   await evaluate(trigger,a,{...client,...override}),{state:'hold',reason:'EVIDENCE_UNAVAILABLE',stage});
 await assertStage('VERIFY_RECEIPT_JOB',{json:p=>{if(p.includes('/jobs?'))throw new Error('private metadata');return client.json(p);}});
 await assertStage('VERIFY_RECEIPT_READ',{log:()=>{throw new Error('private redirect URL');}});
 await assertStage('VERIFY_RECEIPT_PARSE',{log:()=>record+' private payload'});
 await assertStage('VERIFY_RECEIPT_IDENTITY',{log:()=>record.replace('"attempt":3','"attempt":2')});
 const fixedStage=async(stage,path)=>assert.deepEqual(
   await evaluateObserved(trigger,a,{...client,json:p=>{
    if(p.endsWith(path))throw new Error('private body URL token');
    return client.json(p);
   }}),{state:'hold',reason:'EVIDENCE_UNAVAILABLE',stage});
 await fixedStage('PRE_RECEIPT','/git/ref/heads/main');
 await fixedStage('POST_RECEIPT','/pulls/223');
 let exactReads=0;
 assert.deepEqual(await evaluateObserved(trigger,a,{...client,json:p=>{
   const response=client.json(p);
   return p.endsWith('/actions/runs/12') && ++exactReads===2 ?
     {...response,run_attempt:4,status:'in_progress',conclusion:null} : response;
 }}),{state:'hold',reason:'EVIDENCE_UNAVAILABLE',stage:'POST_RECEIPT'});
 assert.deepEqual(await evaluateObserved(trigger,a,{...client,log:()=>{throw new Error('private log URL');}}),
   {state:'hold',reason:'EVIDENCE_UNAVAILABLE',stage:'VERIFY_RECEIPT_READ'});
 assert.deepEqual(await evaluateObserved(trigger,a,client),await evaluate(trigger,a,client));
 const testedPath='/git/trees/'+changeTree+'?recursive=1';
 const withTree=change=>({...client,json:p=>p.endsWith(testedPath)?change(client.json(p)):client.json(p)});
 const addUnlisted=t=>({...t,tree:[...t.tree,file('quality/new-module.mjs',b)]});
 assert.deepEqual(await evaluateObserved(trigger,a,withTree(addUnlisted)),{state:'hold',reason:'CHANGE_SCOPE'});
 const malformed=t=>({...addUnlisted(t),truncated:true});
 assert.deepEqual(await evaluateObserved(trigger,a,withTree(malformed)),
   {state:'hold',reason:'EVIDENCE_UNAVAILABLE',stage:'POST_RECEIPT'});
 const modifiedWorkflow=t=>({...t,tree:t.tree.map(f=>f.path===path?{...f,mode:'100755'}:f)});
 assert.deepEqual(await evaluateObserved(trigger,a,withTree(modifiedWorkflow)),
   {state:'hold',reason:'EVIDENCE_UNAVAILABLE',stage:'POST_RECEIPT'});
 const addEntry=entry=>t=>({...t,tree:[...t.tree,entry]});
 for(const malformedEntry of [
   file('private-unknown-mode',b,'NOT-A-GIT-MODE'),
   {...file('private-mismatched-type',b),type:'tree'},
   {...file('private-mismatched-mode',b,'160000'),type:'blob'},
 ])assert.deepEqual(await evaluateObserved(trigger,a,withTree(addEntry(malformedEntry))),
   {state:'hold',reason:'EVIDENCE_UNAVAILABLE',stage:'POST_RECEIPT'});
 for(const unsupportedEntry of [
   file('private-executable',b,'100755'),
   file('private-symlink',b,'120000'),
   {...file('private-submodule',b,'160000'),type:'commit'},
 ])assert.deepEqual(await evaluateObserved(trigger,a,withTree(addEntry(unsupportedEntry))),
   {state:'hold',reason:'CHANGE_SCOPE'});
 const canonicalTree={...file('canonical-directory',b,'040000'),type:'tree'};
 assert.equal(await evaluateObserved(trigger,a,withTree(addEntry(canonicalTree))).then(x=>x.state),'dry-run-eligible');
 let madeDraft=false;
 const changedDuringLatest={...client,json:path=>{
   const value=client.json(path);
   if(path.includes('/actions/workflows/'))madeDraft=true;
   return path.endsWith('/pulls/223')&&madeDraft?{...value,draft:true}:value;
 }};
 assert.deepEqual(await evaluateObserved(trigger,a,changedDuringLatest),{state:'hold',reason:'PR_NOT_ELIGIBLE'});
 const withWrongBlob={...client,json:p=>p.endsWith('/git/blobs/'+d)?
   {sha:d,encoding:'base64',size:1,content:'YQ=='}:client.json(p)};
 assert.deepEqual(await evaluateObserved(trigger,a,withWrongBlob),
   {state:'hold',reason:'EVIDENCE_UNAVAILABLE',stage:'POST_RECEIPT'});
 const result=await evaluate(trigger,a,client);
 assert.equal(result.state,'dry-run-eligible');
 await assert.rejects(evaluate(trigger,d,client));
 data.get('/git/trees/'+changeTree+'?recursive=1').sha=b;
 await assert.rejects(evaluate(trigger,a,client));
 data.get('/git/trees/'+changeTree+'?recursive=1').sha=changeTree;
 data.get('/git/commits/'+b).tree.sha=rootTree;
 await assert.rejects(evaluate(trigger,a,client));
 data.get('/git/commits/'+b).tree.sha=changeTree;
 data.get('/actions/workflows/456588732/runs?event=pull_request&head_sha='+b+'&per_page=100').total_count=3;
 await assert.rejects(evaluate(trigger,a,client));
});

test('latest same-head Verify is determined by trusted workflow run ordinal, not array order',()=>{
 const green={id:12,run_number:342,run_attempt:1,head_sha:b,repository:meta,head_repository:meta,
  workflow_id:456588732,event:'pull_request',status:'completed',conclusion:'success'};
 const old={...green,id:11,run_number:341};
 const p=workflow_runs=>({total_count:workflow_runs.length,workflow_runs});
 assert.equal(latestExactVerify(p([old,green]),green).id,12);
 assert.equal(latestExactVerify(p([green,old]),green).id,12);
 assert.throws(()=>latestExactVerify(p([green,old]),old));
 assert.throws(()=>latestExactVerify(p([old,{...green,conclusion:'failure'}]),green));
 assert.throws(()=>latestExactVerify(p([old,{...green,status:'queued',conclusion:null}]),green));
 assert.throws(()=>latestExactVerify(p([old,{...green,run_attempt:2}]),green));
 assert.throws(()=>latestExactVerify(p([old,{...green,run_number:341}]),green));
 assert.throws(()=>latestExactVerify(p([old,{...green,id:11}]),green));
 assert.throws(()=>latestExactVerify(p([{...old,run_number:null},green]),green));
 assert.throws(()=>latestExactVerify(p([{...old,head_repository:{id:3}},green]),green));
 assert.throws(()=>latestExactVerify({total_count:3,workflow_runs:[old,green]},green));
});
test('only numeric upstream run identity enters the log binding',()=>{
 const r={workflow_id:456588732,event:'pull_request',id:42,run_attempt:2,untrusted:'do not copy'};
 const trigger={action:'completed',workflow_run:r,repository:meta};
 assert.deepEqual(upstreamBinding(trigger),{upstreamRun:42,upstreamAttempt:2});
 assert.deepEqual(upstreamBinding({...trigger,workflow_run:{...r,id:'42'}}),{});
 assert.deepEqual(upstreamBinding({...trigger,workflow_run:{...r,event:'push'}}),{});
});
