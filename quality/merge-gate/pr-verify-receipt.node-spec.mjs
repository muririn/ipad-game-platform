import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {URL} from 'node:url';
const yaml=readFileSync(new URL('../../.github/workflows/verify.yml',import.meta.url),'utf8');
const job=yaml.split('\n  pr-binding:\n')[1];
const body=job.match(/receipt="\$\(python3 - "\$GITHUB_EVENT_PATH" "\$tmp" <<'PY'\n([\s\S]+?)\n {10}PY\n/)?.[1]
?.split('\n').map(x=>x.slice(10)).join('\n');
assert.ok(body);
function fixture(){
 const repo={id:1499292716,full_name:'muririn/ipad-game-platform',private:true};
 const head={repo:{id:repo.id},sha:'a'.repeat(40),ref:'issue-7'};
 const base={repo:{id:repo.id},sha:'b'.repeat(40),ref:'main'};
 const pr={number:7,user:{id:51231871,type:'User'},draft:false,state:'open',head,base};
 return {
   event:{repository:repo,number:7,pull_request:pr},
   commit:{sha:'c'.repeat(40),parents:[{sha:base.sha},{sha:head.sha}]},
   environment:{GITHUB_SHA:'c'.repeat(40),GITHUB_REF:'refs/pull/7/merge',GITHUB_EVENT_NAME:'pull_request',GITHUB_RUN_ID:'33',GITHUB_RUN_ATTEMPT:'2'},
 };
}
function result({event,commit,environment}){
 const scratch=mkdtempSync(join(tmpdir(),'receipt-'));
 try {
   const a=join(scratch,'event');const b=join(scratch,'commit');
   writeFileSync(a,JSON.stringify(event));writeFileSync(b,JSON.stringify(commit));
   return spawnSync('python3',['-',a,b],{encoding:'utf8',env:environment,input:body});
 }finally{rmSync(scratch,{recursive:true,force:true});}
}
test('fresh result job follows successful Verify, and shell has no candidate checkout or writes',()=>{
 assert.match(job,/needs: \[verify\]/);
 assert.match(job,/needs\.verify\.result == 'success'/);
 assert.match(job,/contents: read/);
 assert.doesNotMatch(job,/actions\/checkout|npm |upload-artifact|--method| -X |permissions: write|secrets\./);
 const shell=job.split('        run: |\n')[1].split('\n').map(x=>x.slice(10)).join('\n');
 execFileSync('bash',['-n'],{input:shell});
});
test('real embedded parser binds exact PR, run/attempt and checked merge parents',()=>{
 const x=fixture(), r=result(x);
 assert.equal(r.status,0,r.stderr);
 assert.deepEqual(JSON.parse(r.stdout),{schema:'ipad-game.verify-pr-checkout.v1',repoId:1499292716,pr:7,run:33,attempt:2,
  base:x.event.pull_request.base.sha,head:x.event.pull_request.head.sha,testedMerge:x.commit.sha});
});
test('wrong or incomplete repo, ref, attempt and merge ancestry all hold',()=>{
 for(const modify of [
   x=>x.event.pull_request.head.repo.id=1,
   x=>x.event.pull_request.base.repo.id=1,
   x=>x.event.pull_request.base.ref='develop',
   x=>x.event.repository.private=false,
   x=>x.event.pull_request.user.id=1,
   x=>x.event.pull_request.draft=true,
   x=>x.event.number=8,
   x=>x.environment.GITHUB_REF='refs/pull/8/merge',
   x=>x.environment.GITHUB_RUN_ATTEMPT='0',
   x=>x.environment.GITHUB_EVENT_NAME='push',
   x=>x.commit.parents.reverse(),
   x=>x.commit.parents.push({sha:'d'.repeat(40)}),
   x=>x.commit.parents[1].sha='d'.repeat(40),
   x=>x.commit.sha='d'.repeat(40),
 ]){
   const x=fixture();modify(x);
   const rejected=result(x);
   assert.equal(rejected.status,1,rejected.stderr);
   assert.equal(rejected.stdout,'');
 }
});


test('a main advance does not replace the actual tested base',()=>{
 const x=fixture();
 x.event.pull_request.base.sha='d'.repeat(40);
 const r=result(x);
 assert.equal(r.status,0,r.stderr);
 assert.equal(JSON.parse(r.stdout).base,x.commit.parents[0].sha);
 const receipt=JSON.parse(r.stdout);
 const canUseForCurrentMain=freshMain=>receipt.base===freshMain;
 assert.equal(canUseForCurrentMain(x.event.pull_request.base.sha),false,'consumer must HOLD on new main');
 assert.equal(canUseForCurrentMain(x.commit.parents[0].sha),true);
});

test('Verify runs on readiness while draft and unrelated events cannot issue a binding',()=>{
 assert.match(yaml, /run: node --test quality\/merge-gate\/pr-verify-receipt\.node-spec\.mjs/);
 const trigger=yaml.split('\n  pull_request:\n')[1]?.split('\n  push:\n')[0];
 assert.match(trigger,/branches: \[main\]/);
 assert.match(yaml, /name: Keep operational issues open\n {8}if: github\.event_name == 'pull_request' && github\.repository == 'muririn\/ipad-game-platform'\n {8}run: node quality\/merge-gate\/operational-issue-close\.mjs/);
 const events=trigger.match(/types: \[([^\]]+)\]/)?.[1].split(', ');
 assert.deepEqual(events,['opened','synchronize','reopened','ready_for_review','edited']);
 const gate=job.match(/\n {4}if: >-\n([\s\S]*?)\n {4}runs-on:/)?.[1]
  .split('&&').map(t=>t.trim());
 assert.deepEqual(gate,[
  "github.event_name == 'pull_request'",
  "needs.verify.result == 'success'",
  "github.repository == 'muririn/ipad-game-platform'",
  "github.event.repository.private",
  "github.event.pull_request.draft == false",
  "github.event.pull_request.head.repo.id == github.event.repository.id",
  "github.event.pull_request.user.id == 51231871",
 ]);
 const ready=fixture();
 ready.event.action='ready_for_review';
 assert.equal(result(ready).status,0);
 const draft=fixture();draft.event.action='opened';draft.event.pull_request.draft=true;
 assert.match(result(draft).stderr,/HOLD: PULL_REQUEST/);
 const wrongRepo=fixture();wrongRepo.event.pull_request.head.repo.id=1;
 assert.match(result(wrongRepo).stderr,/HOLD: REPOSITORY/);
 const push=fixture();push.environment.GITHUB_EVENT_NAME='push';
 assert.match(result(push).stderr,/HOLD: REPOSITORY/);
});
