const utc = s => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(s)) return NaN;
  const t=Date.parse(s);
  return Number.isFinite(t) && new Date(t).toISOString().replace('.000Z','Z')===s ? t/1000 : NaN;
};
const ref = n => Number.isSafeInteger(n) && n>0;
const wait = new Set(['ci','approval','dependency','blocked','handoff','launch']);
function classify(row) {
  if (!ref(row.issue)) return 'unknown';
  if (row.state==='active') return 'active';
  if (row.state==='waiting' && wait.has(row.reason)) return 'wait:'+row.reason;
  if (row.state==='idle' && ref(row.readyIssue) && row.readyIssue!==row.issue) return 'missed';
  if (row.state==='idle') return 'idle';
  return 'unknown';
}
export function occupancy(rows,start,end) {
  const from=utc(start),to=utc(end);
  if (!Array.isArray(rows) || !Number.isFinite(from) || !Number.isFinite(to) ||
    to-from<1 || to-from>86400) throw new TypeError('Invalid observation window');
  const slots=Array.from({length:6},()=>[]);
  const evidence=new Set();
  const total={active:0,missed:0,idle:0,unknown:0,'wait:ci':0,'wait:approval':0,'wait:dependency':0,'wait:blocked':0,'wait:handoff':0,'wait:launch':0};
  for (const row of rows) {
    if (!row || !Number.isInteger(row.slot) || !slots[row.slot]) continue;
    const open=utc(row.start),close=utc(row.end);
    if (!Number.isFinite(open) || !Number.isFinite(close) || close<=open || close<=from || open>=to) continue;
    const label=classify(row);
    slots[row.slot].push({a:Math.max(open,from),b:Math.min(close,to),label,
      refs:label==='missed'?[row.issue,row.readyIssue]:ref(row.issue)?[row.issue]:[]});
  }
  const longest={reason:null,seconds:0};
  for (const s of slots) {
    const breaks=[...new Set([from,to,...s.flatMap(x=>[x.a,x.b])])].sort((a,b)=>a-b);
    let last='',run=0;
    for(let i=1;i<breaks.length;i++) {
      const a=breaks[i-1],b=breaks[i],cross=s.filter(r=>r.a<b && a<r.b);
      const labels=new Set(cross.map(r=>r.label));
      const consistentRefs=cross.every(r=>r.refs.length===cross[0].refs.length && r.refs.every((n,i)=>n===cross[0].refs[i]));
      const label=labels.size===1&&consistentRefs?cross[0].label:'unknown';
      total[label]+=b-a;
      run=label===last?run+b-a:b-a; last=label;
      if(label.startsWith('wait:') && (run>longest.seconds || (run===longest.seconds && label<longest.reason))) {
        longest.reason=label; longest.seconds=run;
      }
      if(label!=='unknown') for(const r of cross) for(const n of r.refs)evidence.add(n);
    }
  }
  const capacity=6*(to-from), measured=capacity-total.unknown;
  return {capacity, measured, coverage:measured/capacity, total, longest,
    evidence:[...evidence].sort((a,b)=>a-b).map(n=>'#'+n)};
}
