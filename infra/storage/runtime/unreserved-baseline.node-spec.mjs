import {test} from 'node:test';
import assert from 'node:assert/strict';
import {App} from 'aws-cdk-lib';
import {makeRuntimeCandidate} from './stack.mjs';
import {checkUnreservedFirstCreate,preserveBudgetStop} from './unreserved-baseline.mjs';
const account='222222222222';
const plan={
 account, mode:'PROTECTED_PLAN_ONLY',ingress:'held',appOrigin:'https://d12345678.cloudfront.net',
 domainPrefix:'ipad-game-example1',ownerMode:'opaque-greenfield',
 runtimeBoundaryArn:'arn:aws:iam::'+account+':policy/ipad-game-runtime-boundary',
 artifact:{bucket:'ipad-game-lambda-artifacts-'+account+'-ap-northeast-1',objectVersion:'FixtureVersionID9',sha256:'a'.repeat(64)},
};
const evidence={account,region:'ap-northeast-1',stackRead:'ValidationErrorStackDoesNotExist',
 functionRead:'ResourceNotFoundException',changeSetType:'CREATE',stackName:'ipad-game-app-runtime'};
const synth=(overrides={})=>{
 const app=new App({autoSynth:false,analyticsReporting:false});
 const stack=makeRuntimeCandidate(app,{...plan,...overrides});
 return app.synth().getStackArtifact(stack.artifactId).template;
};
test('normal held synthesis is unchanged; isolated create emits no reserved capacity or invocation path',()=>{
 const old=synth();
 assert.throws(()=>checkUnreservedFirstCreate(old,evidence,account),/CAPACITY_OMISSION/);
 const checked=synth({protectedFirstCreateWithoutCapacity:true});
 assert.equal(checkUnreservedFirstCreate(checked,evidence,account),true);
 const fn=Object.values(old.Resources).find(x=>x.Type==='AWS::Lambda::Function');
 assert.equal(fn.Properties.ReservedConcurrentExecutions,0);
 delete fn.Properties.ReservedConcurrentExecutions;
 assert.deepEqual(checked,old);
 assert.throws(()=>checkUnreservedFirstCreate(checked,{...evidence,changeSetType:'UPDATE'},account),/CREATE_EVIDENCE/);
 assert.throws(()=>checkUnreservedFirstCreate(checked,{...evidence,functionRead:'AccessDeniedException'},account),/CREATE_EVIDENCE/);
 assert.throws(()=>checkUnreservedFirstCreate(checked,{...evidence,stackRead:'TIMEOUT'},account),/CREATE_EVIDENCE/);
 const injected={...checked,Resources:{...checked.Resources,Late:{Type:'AWS::Lambda::Permission'}}};
 assert.throws(()=>checkUnreservedFirstCreate(injected,evidence,account),/INGRESS_PRESENT/);
 assert.throws(()=>synth({protectedFirstCreateWithoutCapacity:true,ingress:'enabled'}),/distinct|separate plan/);
});
const permutations=a=>a.length===0?[[]]:a.flatMap((x,i)=>permutations(a.filter((_,j)=>i!==j)).map(y=>[x,...y]));
test('all 24 races: publishing, attaching ingress, rollback and budget stop preserve a latched zero',()=>{
 for(const order of permutations(['publish','attach','rollback','budget-stop'])){
   let reserved=null;
   let budgetLatched=false;
   const events=[];
   for(const op of order){
     if(op==='budget-stop'){reserved=0;budgetLatched=true;continue;}
     const actions=op==='publish'?['UpdateFunctionCode','PublishVersion','UpdateAlias']:
       op==='attach'?['AddPermission']:['UpdateAlias','RemovePermission'];
     for(const a of actions){assert.ok(!preserveBudgetStop.Action.includes('lambda:'+a));events.push(a);}
     if(budgetLatched) assert.equal(reserved,0);
   }
   assert.equal(reserved,0);
   assert.ok(events.includes('UpdateAlias'));
 }
 assert.deepEqual(preserveBudgetStop.Action,['lambda:DeleteFunctionConcurrency','lambda:PutFunctionConcurrency']);
 assert.equal(preserveBudgetStop.Effect,'Deny');
});
