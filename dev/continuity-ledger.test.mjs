import {test} from 'vitest';
import assert from 'node:assert/strict';
import {occupancy} from '../quality/work-log/occupancy.mjs';
import {normalizeLaneLedger} from './continuity-ledger.mjs';
const t=s=>new Date(Date.UTC(2026,11,18,16,0,s)).toISOString().replace('.000Z','Z');
const repo='muririn/ipad-game-platform';
const e=(kind,at,id,extra={})=>({source:'issue_work_log',repository:repo,slot:2,issue:220,
 stream:'a',kind,at:t(at),id,...extra});
const calc=(items)=>normalizeLaneLedger(items,{slot:2,start:t(0),end:t(40)});
test('actual starts/stops, out-of-order and duplicate receipts conserve one lane via existing occupancy',()=>{
 const x=e('start',0,'x'),s=e('stop',20,'s',{reason:'ci'}),r=e('resume',25,'r'),y=e('handoff',40,'y');
 const evidence=[y,r,s,x,x,e('accepted',-5,'a')];
 const normalized=calc(evidence);
 assert.deepEqual(normalized,calc(evidence.slice().reverse()));
 assert.equal(normalized.unmeasuredSeconds,0);
 const result=occupancy(normalized.rows,t(0),t(40));
 assert.equal(result.capacity,240);
 assert.equal(result.total.active,35);
 assert.equal(result.total['wait:ci'],5);
 assert.equal(result.total.unknown,200);
});
test('same issue overlap is union; different work simultaneous on the same lane is unknown',()=>{
 const first=[e('start',-2,'a'),e('handoff',30,'b')];
 const second=[e('start',10,'c',{stream:'b'}),e('handoff',40,'d',{stream:'b'})];
 const joined=calc([...first,...second]);
 assert.deepEqual(joined.rows,[{slot:2,state:'active',issue:220,start:t(0),end:t(40)}]);
 const conflict=calc([...first,...second.map(x=>({...x,issue:244}))]);
 assert.equal(conflict.unmeasuredSeconds,20);
 assert.equal(conflict.rows.length,2);
 assert.equal(occupancy(conflict.rows,t(0),t(40)).total.active,20);
});
test('collision and timestamps missing remain unmeasured; CI does not make a lane active',()=>{
 const conflicting=calc([e('start',0,'id'),e('start',5,'id'),e('handoff',15,'stop'),
  e('start',16,'bad-start',{stream:'incomplete',at:null}),e('handoff',40,'bad-end',{stream:'incomplete'}),
  e('ci_finished',25,'run',{source:'github_ci',run:1,attempt:2,job:3}),
  e('ci_finished',25,'retry',{source:'github_ci',run:1,attempt:2,job:3})]);
 assert.equal(conflicting.rejected,1);
 assert.equal(conflicting.conflictingReceiptIds,1);
 assert.equal(conflicting.ciEvidenceCount,1);
 assert.deepEqual(conflicting.rows,[]);
 assert.equal(conflicting.unmeasuredSeconds,40);
});
test('assignable miss requires intersection between explicit vacated slot and separate ready issue only',()=>{
 const idle=[e('idle_start',0,'i0'),e('idle_end',20,'i1')];
 assert.deepEqual(calc(idle).rows,[]);
 const ready=[e('ready_start',10,'r0',{stream:'r',issue:117,independent:true}),
   e('ready_end',40,'r1',{stream:'r',issue:117,independent:true})];
 const result=calc([...idle,...ready]);
 assert.equal(result.unmeasuredSeconds,30);
 assert.equal(occupancy(result.rows,t(0),t(40)).total.missed,10);
 assert.deepEqual(calc([...idle,...ready.map(x=>({...x,issue:220}))]).rows,[]);
 assert.deepEqual(calc([...idle,...ready.map(x=>({...x,independent:false}))]).rows,[]);
});
test('no open-tail inference; source allowlist and unknown date are strict',()=>{
 const result=calc([e('accepted',1,'a'),e('start',2,'b'),
    e('handoff',39,'c',{source:'shared_chat'}),e('handoff',40,'d',{repository:'elsewhere/project'})]);
 assert.equal(result.rows.length,0);
 assert.equal(result.unmeasuredSeconds,40);
 assert.equal(result.rejected,2);
});
test('recognized in-window malformed stop quarantines its stream, not a separate proven stream',()=>{
 const stop=e('stop',20,'stop',{reason:null});
 const result=calc([e('start',0,'a'),stop,e('handoff',40,'b'),
    e('start',0,'c',{issue:244,stream:'b'}),e('handoff',10,'d',{issue:244,stream:'b'})]);
 assert.equal(result.rejected,1);
 assert.equal(result.unmeasuredSeconds,30);
 assert.deepEqual(result.rows,[{slot:2,state:'active',issue:244,start:t(0),end:t(10)}]);
});
test('valid and malformed copies of one receipt ID quarantine only its applicable stream',()=>{
 const start=e('start',0,'a'),valid=e('stop',20,'stop',{reason:'ci'}),invalid={...valid,reason:null};
 const result=calc([start,valid,invalid,e('handoff',40,'b'),
    e('start',0,'c',{issue:244,stream:'b'}),e('handoff',10,'d',{issue:244,stream:'b'})]);
 assert.equal(result.conflictingReceiptIds,1);
 assert.equal(result.unmeasuredSeconds,30);
 assert.equal(result.rows[0]?.issue,244);
});
test('out-of-window or untrusted broken event cannot suppress otherwise observed work',()=>{
 const good=[e('start',0,'a'),e('handoff',40,'b')];
 for (const bad of [
   e('stop',20,'bad',{reason:null,repository:'different/repo'}),
   e('stop',20,'bad',{reason:null,source:'other'}),
   e('stop',20,'bad',{reason:null,slot:1}),
   e('stop',20,'bad',{reason:null,issue:0}),
   e('stop',20,'bad',{reason:null,stream:null}),
   e('unrecognized',20,'bad'),
   e('stop',41,'bad',{reason:null}),
 ]){
  const result=calc([...good,bad]);
  assert.equal(result.unmeasuredSeconds,0);
  assert.equal(result.rows[0]?.state,'active');
 }
});
test('a malformed event cannot retire another stream solely by borrowing its receipt ID',()=>{
 const a=[e('start',0,'a'),e('stop',20,'shared',{reason:'ci'}),e('handoff',40,'b')];
 const b=[e('start',0,'c',{issue:244,stream:'b'}),
    e('stop',15,'shared',{reason:null,issue:244,stream:'b'}),
    e('handoff',40,'d',{issue:244,stream:'b'})];
 const result=calc([...b,...a]);
 assert.equal(result.unmeasuredSeconds,0);
 assert.deepEqual(result.rows.map(row=>[row.issue,row.state]),[[220,'active'],[220,'waiting']]);
});
test('recognizable pre-window malformed stop inside a clipped work span must not manufacture activity',()=>{
 const result=calc([e('start',-30,'early'),e('stop',-5,'bad',{reason:null}),e('handoff',20,'finish')]);
 assert.equal(result.unmeasuredSeconds,40);
 assert.deepEqual(result.rows,[]);
});
test('irrelevant external or other-stream malformed events do not poison clipped safe observations',()=>{
 const good=[e('start',-30,'early'),e('handoff',20,'finish')];
 const others=[e('stop',-31,'n1',{reason:null}),e('stop',41,'n2',{reason:null}),
   e('stop',-5,'n3',{issue:245,stream:'other',reason:null})];
 const result=calc([...good,...others]);
 assert.equal(result.unmeasuredSeconds,20);
 assert.deepEqual(result.rows,[{slot:2,state:'active',issue:220,start:t(0),end:t(20)}]);
});
test('pre-window malformed delimiter does not erase a later independently closed span on same stream',()=>{
 const result=calc([e('start',-30,'early'),e('stop',-5,'bad',{reason:null}),
   e('stop',12,'real-stop',{reason:'approval'}),e('resume',16,'real-resume'),e('handoff',30,'finish')]);
 assert.deepEqual(result.rows,[{slot:2,state:'waiting',issue:220,reason:'approval',start:t(12),end:t(16)},
   {slot:2,state:'active',issue:220,start:t(16),end:t(30)}]);
 assert.equal(result.unmeasuredSeconds,22);
});
test('a fractional stop quarantines its stream without discarding another measured stream',()=>{
 const result=normalizeLaneLedger([
  e('start',0,'old-start'),e('stop',5,'fractional',{at:'2026-12-18T16:00:05.500Z',reason:'ci'}),
  e('handoff',20,'old-end'),e('start',21,'other-start',{stream:'other'}),
  e('handoff',30,'other-end',{stream:'other'}),
 ],{slot:2,start:t(0),end:t(30)});
 assert.equal(result.unmeasuredSeconds,21);
 assert.deepEqual(result.rows,[{slot:2,state:'active',issue:220,start:t(21),end:t(30)}]);
});
