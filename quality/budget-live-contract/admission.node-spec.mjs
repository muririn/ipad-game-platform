import {test} from 'node:test';
import {equal,deepEqual} from 'node:assert/strict';
import {dispatchReleaseStage} from './admission.mjs';

const account='000000000000', month='2026-12', now=Date.parse(month+'-01T00:00:30Z');
const latch={state:'OPEN',revision:1,month};
const fact={budgetArn:'arn:aws:budgets::000000000000:budget/ipad-game-monthly',
  month,limitCents:1600,actualCents:1599,currency:'USD',tagCoverageVerified:true,fresh:true};
const ready={checkedAt:now,pending:false,deliveryVerified:true,targetsVerified:true,
  latch,fact,origin:{kind:'trusted-billing-poll'}};
function setup(snapshot=ready) {
  const calls=[];
  const args={account,cents:1600,revision:1,clock:()=>now,
    withFence:async fn=>fn(async()=>snapshot),
    dispatch:async request=>{calls.push(request);return {...request,acknowledged:true};}};
  return {calls,args};
}
test('blocked stages never reach deployment',async()=>{
  for(const patch of [{pending:true},{pending:undefined},{checkedAt:now+1},
    {checkedAt:now-60000},{checkedAt:now-31000},{targetsVerified:false},{deliveryVerified:false},
    {origin:{}},{fact:undefined},{fact:{...fact,actualCents:1600}},{fact:{...fact,fresh:false}},
    {fact:{...fact,tagCoverageVerified:false}},{latch:{...latch,revision:2}},
    ...['FROZEN','FREEZING','UNKNOWN'].map(state=>({latch:{...latch,state}}))]){
    const {args,calls}=setup({...ready,...patch});
    equal(await dispatchReleaseStage(args),'HOLD');
    equal(calls.length,0);
  }
});
test('fresh admission per stage, duplicate callback cannot submit twice',async()=>{
  const snap={...ready};
  const {args,calls}=setup(snap);
  args.withFence=fn=>Promise.all([fn(()=>snap),fn(()=>snap)]);
  equal(await dispatchReleaseStage(args),'ACKNOWLEDGED');
  snap.latch={...latch,state:'FREEZING'};
  equal(await dispatchReleaseStage(args),'HOLD');
  deepEqual(calls,[{revision:1,month}]);
});
test('missing fence or read refuses; uncertain mutation never retries',async()=>{
  const {args,calls}=setup();
  equal(await dispatchReleaseStage({...args,withFence:undefined}),'HOLD');
  equal(await dispatchReleaseStage({...args,withFence:fn=>fn(()=>{throw Error();})}),'HOLD');
  equal(calls.length,0);
  for(const result of [()=>{throw Error();},()=>null,()=>({acknowledged:true,revision:4}),
    ()=>({acknowledged:true,revision:1,month:'2027-01'})]){
    equal(await dispatchReleaseStage({...args,dispatch:()=>{calls.push(1);return result();}}),'UNKNOWN');
  }
  equal(calls.length,4);
});
