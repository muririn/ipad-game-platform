import assert from 'node:assert/strict';
import {test} from 'vitest';
import {previewContinuityBatch as preview} from './continuity-observation-preview.mjs';
import {summarizeContinuity} from './continuity-summary.mjs';

const t=s=>new Date(Date.UTC(2026,11,19,2,0,s)).toISOString().replace('.000Z','Z');
const first={cutoff:t(0),rows:[]};
const row=(slot,issue,kind,s,id,extra={})=>({repository:'muririn/ipad-game-platform',
 source:'issue_work_log',slot,issue,kind,at:t(s),id,stream:'fixture',...extra});
const batch=(id,from,cutoff,rows,extra={})=>({id,from:t(from),cutoff:t(cutoff),complete:true,rows,...extra});
const metric=x=>summarizeContinuity(x,t(0),t(40));
test('one pair advances a complete cutoff, exact replay retains state and private fields are ignored',()=>{
 const a=row(0,220,'start',2,'a',{privateField:'fixture',reason:'fixture-secret',independent:{raw:'fixture-secret'}}),b=row(0,220,'handoff',22,'b');
 const partial=preview(first,batch('b1',0,15,[a,a]));
 assert.equal(partial.kind,'accepted');assert.equal(metric(partial.state.rows).measured,0);
 const second=batch('b2',15,30,[b,b]);
 const end=preview(partial.state,second);
 assert.equal(end.kind,'accepted');assert.equal(end.state.cutoff,t(30));
 assert.equal(end.state.rows.length,2);assert.equal(metric(end.state.rows).measured,20);
 assert.equal(metric(end.state.rows).total.unknown,220);
 assert.ok(!JSON.stringify(end).includes('privateField'));
 assert.ok(!JSON.stringify(end).includes('fixture-secret'));
 const retry=preview(end.state,batch('b2',15,30,[b]));
 assert.deepEqual(retry,{kind:'accepted',replay:true,state:end.state});
 assert.equal(retry.state,end.state);
});
test('same cutoff conflict changes only diagnostic occupancy, never the processing checkpoint',()=>{
 const a=row(0,220,'start',2,'a'),b=row(0,220,'handoff',12,'b');
 const c=row(1,244,'start',4,'c'),d=row(1,244,'handoff',9,'d');
 const committed=preview(first,batch('b1',0,20,[a,b,c,d])).state;
 const held=preview(committed,batch('b1',0,20,[a,{...b,at:t(13)},c,d,
  row(2,27,'start',0,'fresh-start'),row(2,27,'handoff',10,'fresh-end')]));
 assert.equal(held.kind,'hold');assert.equal(held.reason,'conflicting_replay');
 assert.equal(held.state,committed);assert.equal(held.state.cutoff,t(20));
 assert.equal(metric(committed.rows).measured,15);
 const diag=metric(held.diagnosticRows);
 assert.equal(diag.measured,5);assert.equal(diag.capacity,240);assert.equal(diag.total.unknown,235);
 assert.deepEqual(diag.evidence,['#244']);
});
test('partial, unlinked, invalid markers or unobserved times do not advance the checkpoint',()=>{
 const good=row(0,220,'start',2,'a');
 for(const attempt of [batch('x',0,10,[good],{complete:false}),batch('x',1,10,[good]),
  batch('x',0,10,[{...good,at:t(11)}]),batch('x',0,10,[{...good,source:'github_ci'}]),
  batch('x',0,10,[{...good,at:null}]),batch('x',0,10,[{...good,id:'inv alid'}])]){
  const got=preview(first,attempt);assert.equal(got.kind,'hold');assert.equal(got.state,first);
 }
});
test('no automatic history eviction on capacity overflow',()=>{
 const rows=Array.from({length:4000},(_,i)=>row(0,220,'start',2,'row'+i));
 const full=preview(first,batch('b1',0,20,rows)).state;
 const overflow=preview(full,batch('b2',20,25,[row(1,244,'start',23,'overflow')]));
 assert.deepEqual(overflow,{kind:'hold',reason:'receipt_capacity_exceeded',state:full});
 assert.equal(overflow.state.rows.length,4000);
});

test('out-of-window history and rollback windows hold the existing covered pair',()=>{
 const a=row(0,220,'start',2,'a'),b=row(0,220,'handoff',12,'b');
 const current=preview(first,batch('b1',0,15,[a,b])).state;
 for(const input of [batch('b2',15,30,[{...b,at:t(13)}]),batch('back',15,14,[]),
  batch('at-cutoff-with-old-context',15,30,[a])]){
  const h=preview(current,input);
  assert.equal(h.kind,'hold');assert.equal(h.state,current);
  assert.equal(metric(h.state.rows).measured,10);
  assert.equal(metric(h.state.rows).total.unknown,230);
 }
 const atLowerBound=preview(current,batch('b2',15,30,[row(1,244,'start',15,'new-a'),row(1,244,'handoff',17,'new-b')]));
 assert.equal(atLowerBound.kind,'accepted');
 assert.equal(metric(atLowerBound.state.rows).measured,12);
});
