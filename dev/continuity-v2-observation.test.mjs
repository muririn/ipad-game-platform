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
const noSelection={selection:'unobserved',worker:'unknown',coverage:'unknown',reason:'selection_unobserved'};
test('real v2 receipt cannot claim selection or full worker coverage',()=>{
 assert.deepEqual(v2Observation(scope,v2),noSelection);
});
test('a fictive selection must not repair the missing real selection',()=>{
 const fake=line('assignment_selected','00:30:40Z',{evidence:'synthetic_fixture',worker:'fixture'});
 assert.deepEqual(v2Observation(scope,[...v2,fake]),noSelection);
});
test('selection alone has neither linked worker proof nor coverage',()=>{
 const selected=line('assignment_selected','00:30:40Z',{worker:'fixture'});
 assert.deepEqual(v2Observation(scope,[...v2,selected]),
  {selection:'observed',worker:'unknown',coverage:'unknown',reason:'worker_unlinked'});
});
test('even a complete, linked example is not six-slot coverage',()=>{
 const worker='fixture', selected=line('assignment_selected','00:30:40Z',{worker});
 assert.deepEqual(v2Observation(scope,[...v2.map(r=>r.phase==='notification_received'?r:{...r,worker}),selected]),
  {selection:'observed',worker:'linked',coverage:'unknown',reason:'one_assignment_only'});
});