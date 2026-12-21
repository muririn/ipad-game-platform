import {test} from 'vitest';
import assert from 'node:assert/strict';
import {decideVerifyCompletion} from './dry-run.mjs';
const sha = x => x.repeat(40);
function snapshot() {
  const repository = {id:1499292716,full_name:'muririn/ipad-game-platform',private:true,owner:{id:51231871}};
  const main = sha('a'), head=sha('b'), merged=sha('c'), id=123, attempt=2;
  return {
    trigger:{action:'completed',repository,workflow_run:{id,run_attempt:attempt}},
    latest:{complete:true,id,attempt},
    policy:{runnerCommit:main,protectedInputsUnchanged:true,trustedWorkflowDigest:'a'.repeat(64),testedWorkflowDigest:'a'.repeat(64)},
    run:{id,run_attempt:attempt,workflow_id:456588732,path:'.github/workflows/verify.yml',event:'pull_request',
      repository,head_repository:repository,head_sha:head,status:'completed',conclusion:'success'},
    pr:{number:223,user:{id:51231871,type:'User'},author_association:'OWNER',state:'open',merged:false,draft:false,mergeable:true,mergeable_state:'clean',
      head:{repo:repository,ref:'issue-220',sha:head},base:{repo:repository,ref:'main',sha:main},merge_commit_sha:merged},
    changeSet:{complete:true,base:main,head,files:[{path:'docs/PROJECT_BOARD.md',status:'modified',baseMode:'100644',headMode:'100644'}]},
    main,testedCommit:{sha:merged,parents:[{sha:main},{sha:head}]},
    jobs:['Local checks','Record tested PR merge binding'].map(name=>({name,run_id:id,run_attempt:attempt,head_sha:head,status:'completed',conclusion:'success'})),
    receipt:{schema:'ipad-game.verify-pr-checkout.v1',repoId:repository.id,pr:223,run:id,attempt,base:main,head,testedMerge:merged},
  };
}
test('exact current trusted completion is eligible in dry-run only',()=>{
  assert.deepEqual(decideVerifyCompletion(snapshot()),{state:'dry-run-eligible',pullRequest:223,
    head:sha('b'),base:sha('a'),run:123,attempt:2});
});
test('one mismatch at a time holds; no side effects or extrapolation',()=>{
  for(const [change,reason] of [
    [x=>x.trigger.action='requested','WORKFLOW_SCOPE'],
    [x=>x.run.path='.github/workflows/other.yml','WORKFLOW_SCOPE'],
    [x=>x.run.event='push','WORKFLOW_SCOPE'],
    [x=>x.run.head_repository={id:1},'WORKFLOW_SCOPE'],
    [x=>x.latest.complete=false,'RUN_NOT_CURRENT_SUCCESS'],
    [x=>x.latest.id=124,'RUN_NOT_CURRENT_SUCCESS'],
    [x=>x.trigger.workflow_run.run_attempt=1,'RUN_NOT_CURRENT_SUCCESS'],
    [x=>x.run.conclusion='failure','RUN_NOT_CURRENT_SUCCESS'],
    [x=>x.pr.draft=true,'PR_NOT_ELIGIBLE'],
    [x=>x.pr.mergeable_state='dirty','PR_NOT_ELIGIBLE'],
    [x=>x.pr.user.id=1,'PR_NOT_ELIGIBLE'],
    [x=>x.pr.user.type='Bot','PR_NOT_ELIGIBLE'],
    [x=>delete x.pr.user.type,'PR_NOT_ELIGIBLE'],
    [x=>x.pr.author_association='COLLABORATOR','PR_NOT_ELIGIBLE'],
    [x=>x.pr.base.ref='not-main','PR_NOT_ELIGIBLE'],
    [x=>x.pr.head.repo={id:1},'PR_NOT_ELIGIBLE'],
    [x=>x.main=sha('d'),'LIVE_HEAD_BASE'],
    [x=>x.pr.head.sha=sha('e'),'LIVE_HEAD_BASE'],
    [x=>x.policy.runnerCommit=sha('f'),'VERIFY_DEFINITION'],
    [x=>x.policy.protectedInputsUnchanged=false,'VERIFY_DEFINITION'],
    [x=>x.policy.testedWorkflowDigest='f'.repeat(64),'VERIFY_DEFINITION'],
    [x=>x.changeSet.complete=false,'CHANGE_SCOPE'],
    [x=>x.changeSet.head=sha('f'),'CHANGE_SCOPE'],
    [x=>x.changeSet.files[0].path='.github/workflows/verify.yml','CHANGE_SCOPE'],
    [x=>x.changeSet.files[0].path='quality/merge-gate/dry-run.mjs','CHANGE_SCOPE'],
    [x=>x.changeSet.files[0].path='package-lock.json','CHANGE_SCOPE'],
    [x=>x.changeSet.files[0].path='docs/auth-session-contract.md','CHANGE_SCOPE'],
    [x=>x.changeSet.files[0].path='infra/observability/template.json','CHANGE_SCOPE'],
    [x=>x.changeSet.files[0].status='renamed','CHANGE_SCOPE'],
    [x=>x.changeSet.files[0].headMode='120000','CHANGE_SCOPE'],
    [x=>x.changeSet.files.push({...x.changeSet.files[0]}),'CHANGE_SCOPE'],
    [x=>x.receipt.pr=225,'RECEIPT_BINDING'],
    [x=>x.receipt.attempt=1,'RECEIPT_BINDING'],
    [x=>x.pr.merge_commit_sha=sha('f'),'RECEIPT_BINDING'],
    [x=>x.testedCommit.parents.reverse(),'TESTED_MERGE'],
    [x=>x.testedCommit.parents.push({sha:sha('f')}),'TESTED_MERGE'],
    [x=>x.jobs.push({...x.jobs[0]}),'REQUIRED_JOBS'],
    [x=>x.jobs[0].run_attempt=1,'REQUIRED_JOBS'],
    [x=>x.jobs[1].conclusion='skipped','REQUIRED_JOBS'],
  ]){
    const input=snapshot();change(input);
    assert.deepEqual(decideVerifyCompletion(input),{state:'hold',reason});
  }
});
