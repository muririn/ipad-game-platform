// Pure normalization of already authenticated observation receipts. No network,
// clocks or log scraping; UI and notification code must remain separate.
const sources=new Set(['issue_work_log','github_ci']);
const workKinds=new Set(['accepted','start','stop','resume','handoff']);
const rangeKinds=new Set(['idle_start','idle_end','ready_start','ready_end']);
const reasons=new Set(['ci','approval','dependency','blocked']);
const repo='muririn/ipad-game-platform';
const token=s=>typeof s==='string'&&/^[a-zA-Z0-9._-]{1,80}$/.test(s);
const pos=n=>Number.isSafeInteger(n)&&n>0;
const lane=n=>Number.isInteger(n)&&n>=0&&n<6;
const iso=t=>new Date(t*1000).toISOString().replace('.000Z','Z');
function utc(s){
 if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(s))return NaN;
 const x=Date.parse(s)/1000;
 return Number.isFinite(x)&&iso(x)===s?x:NaN;
}
function normalize(e,slot){
 if(!e||e.repository!==repo||!sources.has(e.source)||!token(e.id)||!pos(e.issue))return;
 const at=utc(e.at);if(!Number.isFinite(at))return;
 if(e.source==='github_ci'){
  if(!pos(e.run)||!pos(e.attempt)||!pos(e.job)||!['ci_started','ci_finished'].includes(e.kind))return;
  return {source:e.source,id:e.id,issue:e.issue,at,kind:e.kind,run:e.run,attempt:e.attempt,job:e.job};
 }
 if(!lane(e.slot)||e.slot!==slot||!token(e.stream)||
   (!workKinds.has(e.kind)&&!rangeKinds.has(e.kind)))return;
 if(e.kind==='stop'&&!reasons.has(e.reason))return;
 if(e.kind.startsWith('ready_')&&e.independent!==true)return;
 return {source:e.source,id:e.id,issue:e.issue,at,kind:e.kind,stream:e.stream,
  ...(e.kind==='stop'?{reason:e.reason}:{})};
}
// A malformed row cannot silently bridge real work across a corrupt lifecycle
// delimiter. Only quarantine the row's own independently recognizable stream.
function recognizableWorkRow(e,slot){
 if(!e||e.source!=='issue_work_log'||e.repository!==repo||e.slot!==slot||
   !pos(e.issue)||!token(e.stream)||!token(e.id)||
   (!workKinds.has(e.kind)&&!rangeKinds.has(e.kind)))return;
 let at=utc(e.at);
 // A canonical fractional timestamp is not a valid seconds-only event, but
 // does identify where this stream would otherwise silently bridge a stop.
 if(!Number.isFinite(at)&&typeof e.at==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(e.at)){
  const ms=Date.parse(e.at);
  if(Number.isFinite(ms)&&new Date(ms).toISOString()===e.at)at=ms/1000;
 }
 if(!Number.isFinite(at))return;
 return {key:e.source+':'+e.id,stream:e.issue+':'+e.stream,at};
}
function intervals(stream){
 const kinds=new Set(stream.map(e=>e.kind));
 if([...kinds].some(k=>rangeKinds.has(k))){
  const start=stream[0],end=stream[1];
  if(stream.length!==2||start.at>=end.at||
    !['idle_start:idle_end','ready_start:ready_end'].includes(start.kind+':'+end.kind))return [];
  return [{a:start.at,b:end.at,state:start.kind.split('_')[0],issue:start.issue}];
 }
 let state='initial', last=null; const out=[];
 for(const x of stream){
  if(last&&last.at>=x.at)return [];
  if(state==='initial'&&x.kind==='accepted')state='accepted';
  else if((state==='initial'||state==='accepted')&&x.kind==='start')state='active';
  else if(state==='active'&&(x.kind==='stop'||x.kind==='handoff')){
   out.push({a:last.at,b:x.at,state:'active',issue:x.issue});
   state=x.kind==='stop'?'waiting':'ended';
  }else if(state==='waiting'&&(x.kind==='resume'||x.kind==='handoff')){
   out.push({a:last.at,b:x.at,state:'waiting',issue:x.issue,reason:last.reason});
   state=x.kind==='resume'?'active':'ended';
  }else if(state==='accepted'&&x.kind==='handoff')state='ended';
  else return [];
  last=x;
 }
 return out; // Never extrapolate an unclosed tail to a polling timestamp.
}
export function normalizeLaneLedger(events,{slot,start,end}={}){
 const from=utc(start),to=utc(end);
 if(!Array.isArray(events)||events.length>4000||!lane(slot)||!Number.isFinite(from)||
    !Number.isFinite(to)||to-from<1||to-from>86400)throw new TypeError('Invalid ledger window');
 const records=new Map(),conflicts=new Set(),malformed=new Map(),unsafe=new Set(),outsideMarkers=new Map();let rejected=0;
 for(const x of events){
  const e=normalize(x,slot);
  if(!e){
   rejected++;
   const partial=recognizableWorkRow(x,slot);
   if(partial){
    if(partial.at>=from&&partial.at<to){
     unsafe.add(partial.stream);
     if(!malformed.has(partial.key))malformed.set(partial.key,new Set());
     malformed.get(partial.key).add(partial.stream);
    }else{
     if(!outsideMarkers.has(partial.stream))outsideMarkers.set(partial.stream,new Set());
     outsideMarkers.get(partial.stream).add(partial.at);
    }
   }
   continue;
  }
  const key=e.source+':'+e.id;const previous=records.get(key);
  if(previous&&JSON.stringify(previous)!==JSON.stringify(e))conflicts.add(key);
  else if(!previous)records.set(key,e);
 }
 const streams=new Map();const ci=new Set();const malformedConflicts=new Set();
 for(const x of events){
  const e=normalize(x,slot);
  if(e?.source==='issue_work_log'&&conflicts.has(e.source+':'+e.id))unsafe.add(e.issue+':'+e.stream);
 }
 for(const [k,e] of records){
  if(conflicts.has(k))continue;
  if(e.source==='issue_work_log'&&malformed.get(k)?.has(e.issue+':'+e.stream)){
   malformedConflicts.add(k);continue;
  }
  if(e.source==='github_ci'){
   if(e.at>=from&&e.at<to)ci.add(e.issue+':'+e.run+':'+e.attempt+':'+e.job+':'+e.kind);
   continue;
  }
  const key=e.issue+':'+e.stream;
  if(unsafe.has(key))continue;
  if(!streams.has(key))streams.set(key,[]);
  streams.get(key).push(e);
 }
 // Check historical delimiters against the original span before clipping.
 // Ignore history beyond that same stream's endpoints; preserve other spans.
 const spans=[...streams].flatMap(([key,s])=>{
  const markers=outsideMarkers.get(key);
  return intervals(s.sort((a,b)=>a.at-b.at))
   .filter(x=>x.a<to&&from<x.b&&(!markers||![...markers].some(t=>x.a<=t&&t<=x.b)));
 }).map(x=>({...x,a:Math.max(from,x.a),b:Math.min(to,x.b)}));
 const breaks=[...new Set([from,to,...spans.flatMap(s=>[s.a,s.b])])].sort((a,b)=>a-b);
 const rows=[];let unmeasuredSeconds=0;
 for(let i=1;i<breaks.length;i++){
  const a=breaks[i-1],b=breaks[i];
  const scope=spans.filter(s=>s.a<b&&s.b>a);
  const observed=scope.filter(s=>s.state!=='ready');
  const ready=[...new Set(scope.filter(s=>s.state==='ready').map(s=>s.issue))].sort((x,y)=>x-y);
  const classes=new Set(observed.map(s=>s.state+':'+s.issue+':'+(s.reason??'')));
  if(classes.size!==1){unmeasuredSeconds+=b-a;continue;}
  const {state,issue,reason}=observed[0];
  const readyIssue=state==='idle'?ready.find(n=>n!==issue):undefined;
  if(state==='idle'&&!readyIssue){unmeasuredSeconds+=b-a;continue;}
  const existing=rows.at(-1);
  if(existing&&existing.end===iso(a)&&existing.issue===issue&&existing.state===state&&
     existing.reason===reason&&existing.readyIssue===readyIssue){existing.end=iso(b);continue;}
  rows.push({slot,state,issue,start:iso(a),end:iso(b),
   ...(reason?{reason}:{}),...(readyIssue?{readyIssue}:{})});
 }
 return {rows,unmeasuredSeconds,ciEvidenceCount:ci.size,rejected,conflictingReceiptIds:new Set([...conflicts,...malformedConflicts]).size};
}
