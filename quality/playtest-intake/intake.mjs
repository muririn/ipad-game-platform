// Product feedback only. No identifiers, prose, I/O, external writes, or real tester data.
const cases = {
  'launch-freezes': {title:'カセット起動で止まる',steps:['棚を開く','ブロック崩しを起動する'],expected:'操作面が表示される',priority:'P1'},
  'return-loses-progress': {title:'棚から再度開くと進行が戻らない',steps:['ブロック崩しを開始','棚へ戻る','同じカセットを開く'],expected:'進行を保持して再開できる',priority:'P1'},
  'touch-no-response': {title:'タッチ操作が反応しない',steps:['ブロック崩しを開始','操作面でパドルを動かす'],expected:'パドルが指に追随する',priority:'P1'},
};
const deviceKinds = new Set(['physical-ipad-safari','local-chromium-touch']);
const outcomeKinds = new Set(['failed','passed','not-tested']);
const revision = /^[0-9a-f]{40}$/;
const shape = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k));
export function collectPlaytestCandidates(observations, openIssues = [], dispositions = []) {
  if (!Array.isArray(observations) || observations.length > 100 || !Array.isArray(openIssues) || openIssues.length > 100
    || !Array.isArray(dispositions) || dispositions.length > 100) throw new TypeError('invalid input');
  const existing = new Map();
  for (const row of openIssues) {
    if (!shape(row,['symptom','issueNumber']) || !Object.hasOwn(cases,row.symptom)
      || !Number.isSafeInteger(row.issueNumber) || row.issueNumber < 1 || existing.has(row.symptom)) throw new TypeError('invalid input');
    existing.set(row.symptom,row.issueNumber);
  }
  const cancelled = new Set();
  for (const row of dispositions) {
    if (!shape(row,['symptom','device','revision','disposition']) || typeof row.symptom !== 'string' || !Object.hasOwn(cases,row.symptom)
      || !deviceKinds.has(row.device) || typeof row.revision !== 'string' || !revision.test(row.revision)
      || !['cancelled','obsolete'].includes(row.disposition)) throw new TypeError('invalid input');
    const key = row.symptom+':'+row.device+':'+row.revision;
    if (cancelled.has(key)) throw new TypeError('invalid input');
    cancelled.add(key);
  }
  const groups = new Map();
  for (const row of observations) {
    if (!shape(row,['consent','device','revision','symptom','outcome']) || row.consent !== 'approved-summary'
      || !deviceKinds.has(row.device) || typeof row.revision !== 'string' || !revision.test(row.revision)
      || !Object.hasOwn(cases,row.symptom) || !outcomeKinds.has(row.outcome)) throw new TypeError('invalid input');
    if (row.outcome === 'not-tested') continue;
    // An explicit prior disposition applies only to that exact observation.
    // An open issue takes precedence: the failed evidence is linked, not dropped.
    if (row.outcome === 'failed' && !existing.has(row.symptom)
      && cancelled.has(row.symptom+':'+row.device+':'+row.revision)) continue;
    const g = groups.get(row.symptom) ?? new Map();
    const stamp = row.device+':'+row.revision;
    const entry = g.get(stamp) ?? {device:row.device,revision:row.revision,outcomes:[]};
    if (!entry.outcomes.includes(row.outcome)) entry.outcomes.push(row.outcome);
    g.set(stamp,entry); groups.set(row.symptom,g);
  }
  return [...groups].sort(([a],[b])=>a.localeCompare(b,'en')).flatMap(([symptom,g])=>{
    const evidence=[...g.values()].sort((a,b)=>(a.device+a.revision).localeCompare(b.device+b.revision,'en'));
    if (!evidence.some(row=>row.outcomes.includes('failed'))) return [];
    for (const item of evidence) item.outcomes.sort();
    return [{category:'product-feedback', symptom, ...cases[symptom], evidence,
      action:existing.has(symptom)?'link-existing':'draft-only', issueNumber:existing.get(symptom)??null}];
  });
}
