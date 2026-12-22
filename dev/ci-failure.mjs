import process from 'node:process';
import {Buffer} from 'node:buffer';
import {pathToFileURL} from 'node:url';
import {TextDecoder} from 'node:util';
const maxInput=128*1024;
const sha=x=>typeof x==='string'&&/^(?!0{40}$)[a-f0-9]{40}$/.test(x);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const identity=x=>x?.repositoryId===1499292716&&x.workflowId===456588732&&positive(x.runId)&&positive(x.attempt)&&sha(x.head)&&sha(x.base)&&x.head!==x.base;
const waiting=new Set(['queued','in_progress','pending','waiting','requested']);
const stages=new Map([
 ['Run npm ci','DEPENDENCY_INSTALL'],['Verify browser scope and fixture contract offline','STATIC_JS_SYNTAX_OR_CHECK'],
 ['Required real Chrome smoke for changed prototypes','CHROME_RUNTIME'],['Build','BUILD'],
 ...['Lint','Type check','Unit tests','Verify merge receipt contract offline','Verify startup evidence contract offline',
 'Verify developer bootstrap template','Verify budget guard template and handler offline','Verify observability missing-data guardrails offline',
 'Package and verify Lambda release candidate','Verify synthetic frontend package on private main (no upload)'].map(name=>[name,'OTHER_TEST']),
]);
const hold=()=>({status:'HOLD',reason:'UNVERIFIED_EVIDENCE'});
// The caller must independently verify the candidate and complete attempt-specific jobs.
// This diagnostic never authenticates evidence or authorizes a merge.
export function classifyVerifyFailure(input){
 const {expected,run,jobPage}=input??{};
 if(!identity(expected)||!identity(run)||['repositoryId','workflowId','runId','attempt','head','base'].some(k=>expected[k]!==run[k])||
  jobPage?.runId!==run.runId||jobPage.attempt!==run.attempt||jobPage.complete!==true||!Array.isArray(jobPage.jobs)||jobPage.jobs.length>100||
  jobPage.jobs.some(j=>j?.run_id!==run.runId||!positive(j.id))||new Set(jobPage.jobs.map(j=>j.id)).size!==jobPage.jobs.length)return hold();
 const found=jobPage.jobs.filter(j=>j.name==='Local checks');
 if(found.length!==1)return hold();
 const [job]=found;
 const result=(status,stage)=>({status,runId:run.runId,...(stage?{stage}:{})});
 if(waiting.has(run.status)&&waiting.has(job.status)&&run.conclusion===null&&job.conclusion===null)return result('PENDING');
 if(run.status!=='completed'||job.status!=='completed')return hold();
 if(run.conclusion==='cancelled'&&job.conclusion==='cancelled')return result('CANCELLED');
 if(run.conclusion==='success'&&job.conclusion==='success')return result('PASSED');
 if(run.conclusion!=='failure'||job.conclusion!=='failure'||!Array.isArray(job.steps)||job.steps.length>100)return hold();
 if(job.steps.length===0)return result('FAILED','NOT_STARTED_OR_UNOBSERVED');
 if(job.steps.some(s=>typeof s?.name!=='string'||s.status!=='completed'||!['success','failure','skipped'].includes(s.conclusion))||
  new Set(job.steps.map(s=>s.name)).size!==job.steps.length)return hold();
 const failed=job.steps.filter(s=>s.conclusion==='failure');
 if(failed.length!==1||!stages.has(failed[0].name))return hold();
 return result('FAILED',stages.get(failed[0].name));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  if(process.argv.length!==2)throw new Error('Usage');
  const chunks=[];
  let size=0;
  for await(const chunk of process.stdin){
   size+=chunk.length;
   if(size>maxInput)throw new Error('Input too large');
   chunks.push(chunk);
  }
  const payload=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
  process.stdout.write(JSON.stringify(classifyVerifyFailure(payload))+'\n');
 }catch{
  process.stderr.write('Invalid CI diagnosis input.\n');
  process.exitCode=2;
 }
}
