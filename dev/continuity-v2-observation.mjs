const repo='muririn/ipad-game-platform';
const required=['notification_received','assignment_selected','first_work_tool','completed'];
const token=x=>typeof x==='string'&&/^[A-Za-z0-9._-]{1,80}$/.test(x);
const valid=x=>Number.isSafeInteger(x)&&x>=0;
const unknown=reason=>({selection:'unobserved',worker:'unknown',coverage:'unknown',reason});
// Pure diagnostic. `records` must come from a trusted collector that independently verifies
// repository, issue/comment identity, author and source timestamps before normalization.
// The evidence field is a record kind, not authentication. Never pass raw event payloads,
// issue text or synthetic fixtures into a production caller. No collector is wired here.
// `asOf` is the collector's UTC observation time in epoch milliseconds, not event input.
// This view never grants authority or derives coverage from one observed assignment.
export function v2Observation(scope, records, asOf){
 if(scope?.repository!==repo||!token(scope.receipt)||!valid(asOf)||!Array.isArray(records)||records.length>16)
  return unknown('invalid_scope');
 const q=new Map();
 for(const r of records){
  if(r?.evidence!=='authenticated_issue_receipt')continue;
  if(r.repository!==scope.repository||r.receipt!==scope.receipt||
    !required.includes(r.phase)||!valid(r.at)||r.at>asOf||(r.worker!==undefined&&!token(r.worker)))return unknown('invalid_observation');
  const before=q.get(r.phase);
  if(before&&(before.at!==r.at||before.worker!==r.worker))return unknown('conflicting_observation');
  q.set(r.phase,r);
 }
 const present=required.map(k=>q.get(k)).filter(Boolean);
 if(present.some((x,i)=>i>0&&x.at<present[i-1].at))return unknown('out_of_order');
 const selected=q.get('assignment_selected');
 if(!selected||!token(selected.worker))return unknown('selection_unobserved');
 const phases=required.map(k=>q.get(k));
 if(phases.some(x=>!x))return {selection:'observed',worker:'unknown',coverage:'unknown',reason:'incomplete_observation'};
 if(phases.slice(1).some(r=>r.worker!==selected.worker))
  return {selection:'observed',worker:'unknown',coverage:'unknown',reason:'worker_unlinked'};
 return {selection:'observed',worker:'linked',coverage:'unknown',reason:'one_assignment_only'};
}
