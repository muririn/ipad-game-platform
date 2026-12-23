// Product feedback only. No identifiers, prose, I/O, external writes, or real tester data.
const catalog = {
  station3d: {
    'launch-freezes': {title:'3D駅の起動で止まる',steps:['棚を開く','3D駅のカセットを起動する'],expected:'駅の3D画面と操作ボタンが表示される',priority:'P1'},
    'interaction-no-response': {title:'3D駅でユイと話せない',steps:['3D駅を開く','駅舎の前にいるユイに近づく','画面の会話ボタンを押す'],expected:'ユイの会話パネルが表示される',priority:'P1'},
    'touch-no-response': {title:'3D駅の移動操作が反応しない',steps:['3D駅を開く','画面左下の移動操作を試す'],expected:'主人公が操作した方向に歩く',priority:'P1'},
  },
};
const deviceKinds = new Set(['physical-ipad-safari','local-chromium-touch']);
const outcomeKinds = new Set(['failed','passed','not-tested']);
const revision = /^(?!0{40}$)[0-9a-f]{40}$/;
const shape = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k));
const previewRecords = new WeakMap();

export function collectPlaytestCandidates(appId, observations, openIssues = [], dispositions = []) {
  if (typeof appId !== 'string' || !Object.hasOwn(catalog,appId)) throw new TypeError('invalid app');
  const cases = catalog[appId];
  if (!Array.isArray(observations) || observations.length > 100 || !Array.isArray(openIssues) || openIssues.length > 100
    || !Array.isArray(dispositions) || dispositions.length > 100) throw new TypeError('invalid input');
  const existing = new Map();
  for (const row of openIssues) {
    if (!shape(row,['appId','symptom','issueNumber']) || row.appId !== appId || typeof row.symptom !== 'string' || !Object.hasOwn(cases,row.symptom)
      || !Number.isSafeInteger(row.issueNumber) || row.issueNumber < 1 || existing.has(row.symptom)) throw new TypeError('invalid input');
    existing.set(row.symptom,row.issueNumber);
  }
  const cancelled = new Set();
  for (const row of dispositions) {
    if (!shape(row,['appId','symptom','device','revision','disposition']) || row.appId !== appId || typeof row.symptom !== 'string' || !Object.hasOwn(cases,row.symptom)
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
      || typeof row.symptom !== 'string' || !Object.hasOwn(cases,row.symptom) || !outcomeKinds.has(row.outcome)) throw new TypeError('invalid input');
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
    const {title,steps,expected,priority} = cases[symptom];
    const candidate = Object.freeze({category:'product-feedback', appId, symptom,
      title, steps:Object.freeze([...steps]), expected, priority,
      evidence:Object.freeze(evidence.map(item=>Object.freeze({...item,outcomes:Object.freeze(item.outcomes)}))),
      action:existing.has(symptom)?'link-existing':'draft-only', issueNumber:existing.get(symptom)??null});
    previewRecords.set(candidate, Object.freeze({
      kind:'playtest-feedback', appId, expected, priority, dedupKey:`playtest-feedback:${appId}:${symptom}`, publicEligible:true,
    }));
    return [candidate];
  });
}


// Same-process bridge: it accepts actual preview results, not serialized copies.
// publicationApproved is an explicit decision supplied by the caller, not an authorization check.
// This function neither posts nor assigns; only the fixed catalog projection can leave it.
export function planPlaytestIntake(appId, entries) {
  const candidates = new Map();
  const linked = new Set();
  let held = 0;
  if (typeof appId !== 'string' || !Object.hasOwn(catalog,appId) || !Array.isArray(entries) || entries.length > 100) {
    return {candidates:[],held:1};
  }
  for (const entry of entries) {
    const fields = shape(entry,['candidate','publicationApproved']) && Reflect.ownKeys(entry).length === 2
      ? Object.getOwnPropertyDescriptors(entry) : null;
    const candidate = fields?.candidate?.value;
    const record = previewRecords.get(candidate);
    if (!record || record.appId !== appId) {
      held++;
      continue;
    }
    if (candidate.action === 'link-existing') {
      linked.add(record.dedupKey);
      held++;
      continue;
    }
    if (fields.publicationApproved.value !== true) {
      held++;
      continue;
    }
    candidates.set(record.dedupKey,record);
  }
  return {candidates:[...candidates.values()].filter(({dedupKey})=>!linked.has(dedupKey))
    .sort((a,b)=>a.dedupKey.localeCompare(b.dedupKey,'en')),held};
}
