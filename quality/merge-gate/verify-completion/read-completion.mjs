import { appendFileSync, readFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { TextDecoder } from "node:util";
import { pathToFileURL,URL } from 'node:url';
import process from 'node:process';
import { decideVerifyCompletion } from './dry-run.mjs';
const repo = '/repos/muririn/ipad-game-platform';
const policyWorkflow = '.github/workflows/verify.yml';
const safe = new Set(['docs/PROJECT_BOARD.md','docs/game-design-playtest-guide.md']);
const oid = x => typeof x==='string' && /^[a-f0-9]{40}$/.test(x);
const integer = x => Number.isSafeInteger(x) && x>0;
const requireFact = x => { if (!x) throw new Error('incomplete evidence'); };
const logLimit = 1024*1024;
const receiptSchema = 'ipad-game.verify-pr-checkout.v1';
export function parseReceipt(log) {
  requireFact(typeof log==='string' && log.length<=logLimit);
  const marker=/^(?:\d{4}-\d{2}-\d{2}T[0-9:.]+Z )?VERIFY_PR_CHECKOUT_V1 /;
  const candidates=log.split(/\r?\n/).filter(line=>marker.test(line));
  requireFact(candidates.length===1);
  const data=candidates[0].replace(marker,'');
  // Exactly the compact JSON emitted by the trusted Verify job, ordered fields
  // and strict syntax; duplicate keys, escaped names and free text are rejected.
  requireFact(typeof data==='string' && /^\{"schema":"ipad-game\.verify-pr-checkout\.v1","repoId":[1-9][0-9]{0,14},"pr":[1-9][0-9]{0,11},"run":[1-9][0-9]{0,14},"attempt":[1-9][0-9]{0,8},"base":"[a-f0-9]{40}","head":"[a-f0-9]{40}","testedMerge":"[a-f0-9]{40}"\}$/.test(data));
  const r=JSON.parse(data);
  requireFact(r.schema===receiptSchema && [r.repoId,r.pr,r.run,r.attempt].every(integer));
  return r;
}
function validTreeEntryType(f) {
  return f.type==='tree'?f.mode==='040000':
    f.type==='blob'?['100644','100755','120000'].includes(f.mode):
      f.type==='commit'&&f.mode==='160000';
}
function treeMap(tree) {
  requireFact(tree?.truncated===false && Array.isArray(tree.tree));
  const m=new Map();
  const seen=new Set();
  for (const f of tree.tree) {
    requireFact(typeof f?.path==='string' && f.path.length>0 && !seen.has(f.path) && oid(f.sha) && validTreeEntryType(f));
    seen.add(f.path);
    if(f.type==='tree') continue;
    m.set(f.path,{sha:f.sha,mode:f.mode});
  }
  return m;
}
class ChangeScopeError extends Error {}
export function mergeChanges(base, tested) {
  requireFact(oid(base?.sha) && oid(tested?.sha));
  const old=treeMap(base),fresh=treeMap(tested),files=[];
  const workflow=old.get(policyWorkflow), candidateWorkflow=fresh.get(policyWorkflow);
  requireFact(workflow?.mode==='100644' && candidateWorkflow?.mode===workflow.mode &&
    candidateWorkflow?.sha===workflow.sha);
  for(const path of new Set([...old.keys(),...fresh.keys()])){
    const a=old.get(path),b=fresh.get(path);
    if(a?.sha===b?.sha && a?.mode===b?.mode) continue;
    if(!(safe.has(path) && a?.mode==='100644' && b?.mode==='100644'))throw new ChangeScopeError();
    files.push({path,status:'modified',baseMode:a.mode,headMode:b.mode});
  }
  return {files,workflowBlob:workflow.sha};
}
async function bounded(response,limit) {
  requireFact(response.ok && response.body);
  const reader=response.body.getReader(), decoder=new TextDecoder('utf-8',{fatal:true});
  let bytes=0,text='';
  try {
    for(;;) {
      const {done,value}=await reader.read();
      if(done) return text+decoder.decode();
      bytes+=value.length;requireFact(bytes<=limit);
      text+=decoder.decode(value,{stream:true});
    }
  } finally { await reader.cancel().catch(()=>{}); }
}
const numbered=(data,key)=> {
  requireFact(Array.isArray(data?.[key]) && Number.isInteger(data.total_count) &&
    data.total_count===data[key].length && data.total_count<100);
  return data[key];
};
export function latestExactVerify(page, expected) {
  const candidates=numbered(page,'workflow_runs');
  requireFact(candidates.length>0 && integer(expected?.id) && integer(expected.run_number) &&
    integer(expected.run_attempt) && oid(expected.head_sha));
  const ids=new Set(), ordinal=new Set();
  let latest;
  for (const r of candidates) {
    requireFact(integer(r?.id) && integer(r.run_number) && integer(r.run_attempt) &&
      !ids.has(r.id) && !ordinal.has(r.run_number) && r.workflow_id===456588732 &&
      r.repository?.id===1499292716 && r.head_repository?.id===1499292716 &&
      r.event==='pull_request' && r.head_sha===expected.head_sha);
    ids.add(r.id); ordinal.add(r.run_number);
    if (!latest || r.run_number>latest.run_number) latest=r;
  }
  requireFact(latest.id===expected.id && latest.run_number===expected.run_number &&
    latest.run_attempt===expected.run_attempt && latest.status==='completed' && latest.conclusion==='success');
  return latest;
}
export function upstreamBinding(trigger) {
  const r=trigger?.workflow_run;
  if(trigger?.action!=='completed' || trigger?.repository?.id!==1499292716 ||
    r?.workflow_id!==456588732 || r.event!=='pull_request' ||
    !integer(r.id) || !integer(r.run_attempt))return {};
  return {upstreamRun:r.id,upstreamAttempt:r.run_attempt};
}
export function makeReader(token, request=globalThis.fetch) {
  requireFact(typeof token==='string' && token.length>=20);
  const get=(url,authenticated) => request(url,{
    redirect:'manual', signal:globalThis.AbortSignal.timeout(10_000),
    headers:authenticated?{authorization:'Bearer '+token, accept:'application/vnd.github+json'}:{},
  });
  function api(path) {
    requireFact(path.startsWith(repo+'/') && !path.includes('..') && !path.includes('#'));
    return get('https://api.github.com'+path,true);
  }
  async function json(path) {
    const response=await api(path);
    requireFact(!/rel="next"/.test(response.headers.get('link')??''));
    return JSON.parse(await bounded(response,8*logLimit));
  }
  async function log(id) {
    requireFact(integer(id));
    let response=await api(repo+'/actions/jobs/'+id+'/logs');
    if(response.status===302 || response.status===307){
      const url=new URL(response.headers.get('location'));
      // Do not send authorization to the presigned redirect, log the URL,
      // or follow another hop. Unexpected provider host remains HOLD.
      requireFact(url.protocol==='https:' && !url.port && !url.username && !url.password &&
        (url.hostname.endsWith('.blob.core.windows.net') || url.hostname==='results-receiver.actions.githubusercontent.com'));
      response=await get(url.href,false);
    }
    return bounded(response,logLimit);
  }
  return {json,log};
}
async function evaluateImpl(trigger, runnerCommit, client, receiptVerified) {
  const {json,log}=client;
  const runId=trigger?.workflow_run?.id;
  requireFact(trigger?.action==='completed' && trigger.repository?.id===1499292716 &&
    trigger.workflow_run.workflow_id===456588732 && integer(runId) && oid(runnerCommit));
  const mainRef=await json(repo+'/git/ref/heads/main');
  requireFact(mainRef?.ref==='refs/heads/main' && mainRef.object.sha===runnerCommit);
  const run=await json(repo+'/actions/runs/'+runId);
  requireFact(run.id===runId && run.workflow_id===456588732 && run.event==='pull_request' &&
    run.run_attempt===trigger.workflow_run.run_attempt && integer(run.run_attempt) && oid(run.head_sha));
  let jobs, binding, contents, receipt;
  try {
    jobs=numbered(await json(repo+'/actions/runs/'+runId+'/attempts/'+run.run_attempt+'/jobs?per_page=100'),'jobs');
    const bindings=jobs.filter(j=>j.name==='Record tested PR merge binding');
    requireFact(bindings.length===1 && bindings[0].run_id===run.id && bindings[0].run_attempt===run.run_attempt &&
      bindings[0].status==='completed' && bindings[0].conclusion==='success');
    binding=bindings[0];
  } catch {
    return {state:'hold',reason:'EVIDENCE_UNAVAILABLE',stage:'VERIFY_RECEIPT_JOB'};
  }
  try {
    contents=await log(binding.id);
  } catch {
    return {state:'hold',reason:'EVIDENCE_UNAVAILABLE',stage:'VERIFY_RECEIPT_READ'};
  }
  try {
    receipt=parseReceipt(contents);
  } catch {
    return {state:'hold',reason:'EVIDENCE_UNAVAILABLE',stage:'VERIFY_RECEIPT_PARSE'};
  }
  if(!(receipt.run===runId && receipt.attempt===run.run_attempt && receipt.base===runnerCommit && receipt.head===run.head_sha))
    return {state:'hold',reason:'EVIDENCE_UNAVAILABLE',stage:'VERIFY_RECEIPT_IDENTITY'};
  receiptVerified?.();
  const pr=await json(repo+'/pulls/'+receipt.pr);
  const testedCommit=await json(repo+'/git/commits/'+receipt.testedMerge);
  requireFact(testedCommit.sha===receipt.testedMerge && testedCommit.parents?.length===2 &&
    testedCommit.parents[0].sha===runnerCommit && testedCommit.parents[1].sha===run.head_sha);
  const baseCommit=await json(repo+'/git/commits/'+runnerCommit);
  const headCommit=await json(repo+'/git/commits/'+run.head_sha);
  requireFact(baseCommit.sha===runnerCommit && headCommit.sha===run.head_sha);
  async function exactTree(commit) {
    const treeId=commit?.tree?.sha;
    requireFact(oid(treeId));
    const tree=await json(repo+'/git/trees/'+treeId+'?recursive=1');
    requireFact(tree.sha===treeId);
    return tree;
  }
  const a=await exactTree(baseCommit);
  const headTree=await exactTree(headCommit);
  const b=await exactTree(testedCommit);
  const {files,workflowBlob}=mergeChanges(a,b);
  const headChanges=mergeChanges(a,headTree);
  requireFact(Number.isInteger(pr.changed_files) && files.length===pr.changed_files &&
    files.length===headChanges.files.length && files.every(f=>headChanges.files.some(h=>h.path===f.path)) &&
    headChanges.workflowBlob===workflowBlob && headTree.sha===b.sha);
  const raw=await json(repo+'/git/blobs/'+workflowBlob);
  requireFact(raw?.encoding==='base64' && typeof raw.content==='string' && raw.sha===workflowBlob && raw.size<=logLimit);
  const bytes=Buffer.from(raw.content,'base64');
  requireFact(Number.isSafeInteger(raw.size) && raw.size===bytes.length);
  const object=Buffer.concat([Buffer.from('blob '+bytes.length+'\0'),bytes]);
  const objectSha=await globalThis.crypto.subtle.digest('SHA-1',object);
  requireFact(Buffer.from(objectSha).toString('hex')===workflowBlob);
  const digest=await globalThis.crypto.subtle.digest('SHA-256',bytes);
  const fingerprint=Buffer.from(digest).toString('hex');
  const latest=latestExactVerify(await json(repo+'/actions/workflows/456588732/runs?event=pull_request&head_sha='+run.head_sha+'&per_page=100'),run);
  const reread=await json(repo+'/git/ref/heads/main'), prNow=await json(repo+'/pulls/'+receipt.pr);
  requireFact(reread?.ref==='refs/heads/main' && reread.object?.sha===runnerCommit &&
    prNow.head?.sha===pr.head?.sha && prNow.base?.sha===pr.base?.sha && prNow.merge_commit_sha===pr.merge_commit_sha);
  const finalRun=await json(repo+'/actions/runs/'+runId);
  requireFact(finalRun.id===runId && finalRun.workflow_id===run.workflow_id &&
    finalRun.run_attempt===run.run_attempt && finalRun.head_sha===run.head_sha &&
    finalRun.event===run.event && finalRun.status==='completed' && finalRun.conclusion==='success');
  return decideVerifyCompletion({trigger,run,pr:prNow,main:runnerCommit,testedCommit,jobs,receipt,
    latest:{complete:true,id:latest.id,attempt:latest.run_attempt},
    changeSet:{complete:true,base:runnerCommit,head:run.head_sha,files},
    policy:{runnerCommit,protectedInputsUnchanged:true,trustedWorkflowDigest:fingerprint,testedWorkflowDigest:fingerprint}});
}
export const evaluate=(trigger,runnerCommit,client)=>evaluateImpl(trigger,runnerCommit,client);
export async function evaluateObserved(trigger, runnerCommit, client) {
  let stage='PRE_RECEIPT';
  try {
    return await evaluateImpl(trigger,runnerCommit,client,()=>{stage='POST_RECEIPT';});
  } catch(error) {
    if(stage==='POST_RECEIPT' && error instanceof ChangeScopeError)return {state:'hold',reason:'CHANGE_SCOPE'};
    return {state:'hold',reason:'EVIDENCE_UNAVAILABLE',stage};
  }
}
async function main() {
  let result={state:'hold',reason:'EVIDENCE_UNAVAILABLE'}, observed={};
  try {
    const trigger=JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH,'utf8'));
    observed=upstreamBinding(trigger);
    result=await evaluateObserved(trigger,process.env.GITHUB_SHA,makeReader(process.env.READ_TOKEN));
  } catch {
    // Never emit downloaded log contents, presigned URLs, errors or secrets.
  }
  const report='Verify completion (read-only): '+JSON.stringify({...result,...observed})+'\n';
  if(process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,report);
  process.stdout.write(report);
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await main();
