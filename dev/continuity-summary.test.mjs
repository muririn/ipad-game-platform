import {test} from 'vitest';
import assert from 'node:assert/strict';
import {summarizeContinuity} from './continuity-summary.mjs';

const t=s=>new Date(Date.UTC(2026,11,18,17,0,s)).toISOString().replace('.000Z','Z');
const e=(slot,issue,kind,s,id,more={})=>({repository:'muririn/ipad-game-platform',
 source:'issue_work_log',slot,issue,kind,at:t(s),id,stream:'fixture',...more});
const sum=xs=>summarizeContinuity(xs,t(0),t(40));

test('fixed six slots conserve 240 slot seconds and longest wait tie is stable',()=>{
 const xs=[
   e(0,220,'start',0,'a'),e(0,220,'stop',10,'b',{reason:'ci'}),e(0,220,'resume',20,'c'),
   e(0,220,'handoff',30,'d'),
   e(1,239,'start',0,'e'),e(1,239,'stop',10,'f',{reason:'approval'}),e(1,239,'handoff',20,'g'),
   e(2,244,'idle_start',0,'h'),e(2,244,'idle_end',20,'i'),
   e(2,117,'ready_start',5,'j',{independent:true}),e(2,117,'ready_end',15,'k',{independent:true}),
 ];
 const result=sum(xs);
 assert.deepEqual(result.total,{active:30,missed:10,idle:0,unknown:180,
   'wait:ci':10,'wait:approval':10,'wait:dependency':0,'wait:blocked':0,'wait:handoff':0,'wait:launch':0});
 assert.equal(result.capacity,240);
 assert.equal(result.measured,60);
 assert.equal(result.coverage,.25);
 assert.deepEqual(result.longest,{reason:'wait:approval',seconds:10});
 assert.deepEqual(result.evidence,['#117','#220','#239','#244']);
 assert.deepEqual(sum([...xs.toReversed(),xs[1],xs[2],xs[8]]),result);
});
test('bounded handoff at the same timestamp is valid in half-open spans; conflicting source events are not',()=>{
 const before=[e(0,220,'start',0,'p'),e(0,220,'handoff',20,'q')];
 const after=[e(0,239,'start',20,'s'),e(0,239,'handoff',40,'t')];
 assert.equal(sum([...before,...after]).total.active,40);
 const unbounded=[before[0],e(0,220,'stop',20,'bad',{reason:'approval'}),before[1],...after];
 assert.equal(sum(unbounded).total.active,20);
 assert.equal(sum(unbounded).total.unknown,220);
});
test('CI is not work, non-slot keys are ignored, and private receipt input never enters outputs',()=>{
 const c=e(0,220,'ci_finished',28,'private-ci',{source:'github_ci',run:55,attempt:2,job:66});
 assert.equal(sum([c,e(6,220,'start',1,'ignored')]).total.unknown,240);
 const activity=[e(0,220,'start',0,'raw-start',{actor:'PRIVATE_ACTOR'}),e(0,220,'handoff',10,'raw-end')];
 const serialized=JSON.stringify(sum([...activity,c]));
 for(const x of ['PRIVATE_ACTOR','private-ci','raw-start','fixture','ciEvidenceCount','conflictingReceiptIds'])
   assert.ok(!serialized.includes(x));
 assert.throws(()=>sum(null),TypeError);
});
test('cross-slot copies of one authoritative lifecycle event cannot double count work',()=>{
 const active=[e(0,220,'start',0,'shared-start'),e(0,220,'handoff',16,'shared-end')];
 const copied=active.map(x=>({...x,slot:1}));
 const independent=[e(2,244,'start',0,'own-start'),e(2,244,'handoff',6,'own-end')];
 const result=sum([...copied,...independent,...active]);
 assert.equal(result.total.active,6);
 assert.equal(result.total.unknown,234);
 assert.deepEqual(result.evidence,['#244']);
});
test('only validated same-repository cross-slot IDs affect their own streams; matching within same slot dedupes',()=>{
 const active=[e(0,220,'start',0,'owned'),e(0,220,'handoff',16,'end')];
 const forged=[
   e(1,220,'start',0,'owned',{at:null}),
   e(1,220,'start',0,'owned',{repository:'other/repo'}),
   e(9,220,'start',0,'owned'),
   e(1,220,'stop',2,'owned',{reason:null}),
   e(1,220,'ci_started',0,'owned',{source:'github_ci',run:5,attempt:1,job:6}),
 ];
 assert.deepEqual(sum([...active,active[0],...forged]),sum(active));
 assert.equal(sum(active).total.active,16);
});

test('elapsed time between observed assignments is not classified as wait or idle',()=>{
 const before=[e(0,220,'start',0,'gap-a'),e(0,220,'handoff',10,'gap-b')];
 const after=[e(0,277,'start',30,'gap-c'),e(0,277,'handoff',40,'gap-d')];
 const {total}=sum([...before,...after]);
 assert.equal(total.active,20);
 assert.equal(total.unknown,220); // 20 on lane zero, plus five unobserved lanes
 assert.equal(total['wait:handoff'],0);
 assert.equal(total.idle,0);
 assert.equal(total.missed,0);
});
