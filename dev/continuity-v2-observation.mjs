const repo='muririn/ipad-game-platform';
const required=['notification_received','assignment_selected','first_work_tool','completed'];
const token=x=>typeof x==='string'&&/^[A-Za-z0-9._-]{1,80}$/.test(x);
const valid=x=>Number.isSafeInteger(x)&&x>=0;
const unknown=reason=>({selection:'unobserved',worker:'unknown',coverage:'unknown',reason});
// Authenticated issue receipts and synthetic fixtures may be shown separately.
// This view never grants authority or derives coverage from one observed assignment.
export function v2Observation(scope, records){
 if(scope?.repository!==repo||!token(scope.receipt)||!Array.isArray(records)||records.length>16)
  return unknown('invalid_scope');
 const q=new Map();
 for(const r of records){
  if(r?.evidence!=='authenticated_issue_receipt')continue;
  if(r.repository!==scope.repository||r.receipt!==scope.receipt||
    !required.includes(r.phase)||!valid(r.at))return unknown('invalid_observation');
  const before=q.get(r.phase);
  if(before&&(before.at!==r.at||before.worker!==r.worker))return unknown('conflicting_observation');
  q.set(r.phase,r);
 }
 const selected=q.get('assignment_selected');
 if(!selected||!token(selected.worker))return unknown('selection_unobserved');
 const phases=required.map(k=>q.get(k));
 if(phases.some(x=>!x))return {selection:'observed',worker:'unknown',coverage:'unknown',reason:'incomplete_observation'};
 if(phases.some((x,i)=>i>0&&x.at<phases[i-1].at))return unknown('out_of_order');
 if(phases.slice(1).some(r=>r.worker!==selected.worker))
  return {selection:'observed',worker:'unknown',coverage:'unknown',reason:'worker_unlinked'};
 return {selection:'observed',worker:'linked',coverage:'unknown',reason:'one_assignment_only'};
}