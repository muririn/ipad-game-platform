import assert from 'node:assert/strict';
import {test} from 'vitest';
import {v2Observation} from './continuity-v2-observation.mjs';

const scope={repository:'muririn/ipad-game-platform',receipt:'7857338414'};
const line=(phase,at,extra={})=>({...scope,evidence:'authenticated_issue_receipt',phase,at:Date.parse('2026-12-19T'+at),...extra});
// Timestamps from #220's recorded v2 trial. No operator identity or selection time was recorded.
const v2=[
 line('notification_received','00:27:03.561Z'),
 line('first_work_tool','00:30:51Z'),
 line('completed','00:30:57Z'),
];
const asOf=Date.parse('2026-12-19T00:31:00Z');
const observe=records=>v2Observation(scope,records,asOf);
const noSelection={selection:'unobserved',worker:'unknown',coverage:'unknown',reason:'selection_unobserved'};
test('real v2 receipt cannot claim selection or full worker coverage',()=>{
 assert.deepEqual(observe(v2),noSelection);
});
test('a fictive selection must not repair the missing real selection',()=>{
 const fake=line('assignment_selected','00:30:40Z',{evidence:'synthetic_fixture',worker:'fixture'});
 assert.deepEqual(observe([...v2,fake]),noSelection);
});
test('selection alone has neither linked worker proof nor coverage',()=>{
 const selected=line('assignment_selected','00:30:40Z',{worker:'fixture'});
 assert.deepEqual(observe([...v2,selected]),
  {selection:'observed',worker:'unknown',coverage:'unknown',reason:'worker_unlinked'});
});
test('even a complete, linked example is not six-slot coverage',()=>{
 const worker='fixture', selected=line('assignment_selected','00:30:40Z',{worker});
 assert.deepEqual(observe([...v2.map(r=>r.phase==='notification_received'?r:{...r,worker}),selected]),
  {selection:'observed',worker:'linked',coverage:'unknown',reason:'one_assignment_only'});
});
const unknown=reason=>({selection:'unobserved',worker:'unknown',coverage:'unknown',reason});
test('contradictory duplicate receipts fail closed even when selection is missing',()=>{
 assert.deepEqual(observe([...v2,line('first_work_tool','00:30:52Z')]),unknown('conflicting_observation'));
 assert.deepEqual(observe([...v2,v2[1]]),noSelection);
});
test('observed timestamp inversion fails closed even when selection is missing',()=>{
 assert.deepEqual(observe([v2[0],v2[1],line('completed','00:30:50Z')]),unknown('out_of_order'));
});
test('future and malformed timestamps, and malformed worker IDs, fail closed',()=>{
 for(const invalid of [line('completed','00:31:01Z'),{...v2[2],at:NaN},{...v2[2],worker:42}])
  assert.deepEqual(observe([v2[0],invalid]),unknown('invalid_observation'));
 assert.deepEqual(v2Observation(scope,v2,NaN),unknown('invalid_scope'));
});
test('GitHub activity does not substitute for an observed worker start',()=>{
 const worker='fixture';
 const received=v2[0];
 const selected=line('assignment_selected','00:30:40Z',{worker});
 const ended=line('completed','00:30:57Z',{worker});
 const activity=line('first_work_tool','00:30:51Z',{worker,evidence:'github_pull_request'});
 const expected={selection:'observed',worker:'unknown',coverage:'unknown',reason:'incomplete_observation'};
 assert.deepEqual(observe([received,selected,ended]),expected);
 assert.deepEqual(observe([received,selected,activity,ended]),expected);
 const started=line('first_work_tool','00:30:51Z',{worker});
 assert.deepEqual(observe([received,selected,activity,started,ended]),
  {selection:'observed',worker:'linked',coverage:'unknown',reason:'one_assignment_only'});
});
