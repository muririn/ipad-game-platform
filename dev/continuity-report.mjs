import {readFileSync, mkdtempSync, writeFileSync, linkSync, rmSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import process from 'node:process';
import {summarizeContinuity} from './continuity-summary.mjs';
import {initialFreshness, reduceFreshness} from '../quality/kpi-freshness/freshness.mjs';

const minute = 60_000;
const iso = at => new Date(at).toISOString().replace('.000Z', 'Z');
const integer = n => Number.isSafeInteger(n) && n >= 0;
const fields = ['at','lastObservation','lastSuccessfulFetchAt','latestFetch','outageSince','lastRecovery'];
const hasFields = (x, keys) => x && typeof x === 'object' && !Array.isArray(x) && keys.every(k => Object.hasOwn(x,k));

function independentObservation(input) {
  if (!hasFields(input,['at','slots']) || !integer(input.at) || !Array.isArray(input.slots) || input.slots.length !== 6) return undefined;
  const slots = new Map();
  for (const sample of input.slots) {
    if (!hasFields(sample,['slot','at','state']) || !Number.isInteger(sample.slot) || sample.slot < 0 || sample.slot > 5 ||
        sample.at !== input.at || !['busy','idle'].includes(sample.state) || slots.has(sample.slot)) return undefined;
    slots.set(sample.slot,sample.state);
  }
  return {at:input.at,slots:Array.from({length:6},(_,slot)=>slots.get(slot))};
}
function checkpoint(state) {
  return {...Object.fromEntries(fields.map(k => [k,state[k]])),
    lastObservation: state.lastObservation === null ? null : {at:state.lastObservation.at,slots:[...state.lastObservation.slots]},
    lastRecovery: state.lastRecovery === null ? null : {at:state.lastRecovery.at,durationMs:state.lastRecovery.durationMs}};
}
export function buildReport(input) {
  if (!hasFields(input,['at','event','events','previous'])) throw new Error('Invalid report input');
  const {at,event,events,previous} = input;
  if (!integer(at) || at % 1000 !== 0 || at < 1440*minute || !hasFields(event,['type']) ||
      !['tick','fetched','fetch_failed'].includes(event.type) || !Array.isArray(events) || events.length > 4000 ||
      (previous !== null && (!hasFields(previous,fields) || !integer(previous.at) || previous.at >= at ||
        (previous.lastSuccessfulFetchAt !== null && (!integer(previous.lastSuccessfulFetchAt) || previous.lastSuccessfulFetchAt > previous.at)) ||
        (previous.latestFetch === 'none' && previous.lastObservation !== null)))) {
    throw new Error('Invalid report input or checkpoint');
  }
  const result = reduceFreshness(previous === null ? initialFreshness() : previous, {at,type:event.type,
    ...(event.type === 'fetched' ? {observation:independentObservation(event.observation)} : {})});
  if (!result.accepted) throw new Error('Invalid checkpoint');
  const end = iso(at);
  return {version:1,at,checkpoint:checkpoint(result.state),health:result.display,currentDisplay:presentCurrentHealth({health:result.display}),notice:result.state.notice,
    windows:{minutes30:summarizeContinuity(events,iso(at-30*minute),end),hours24:summarizeContinuity(events,iso(at-1440*minute),end)}};
}
// Atomic, create-only publication: input and all checks finish before writing;
// temporary directory and file are private and on the output filesystem.
export function writeReport(output, report) {
  const temporary = mkdtempSync(join(dirname(output),'.continuity-report-'));
  try {
    const pending = join(temporary,'report.json');
    writeFileSync(pending,JSON.stringify(report)+'\n',{flag:'wx',mode:0o600});
    linkSync(pending,output);
  } finally { rmSync(temporary,{recursive:true,force:true}); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4) throw new Error('Expected input and output paths');
    const report = buildReport(JSON.parse(readFileSync(process.argv[2],'utf8')));
    writeReport(process.argv[3],report);
  } catch {
    process.stderr.write('Continuity report rejected; no output overwritten.\n');
    process.exitCode = 1;
  }
}

// Project the report's current health for display. No time or window arithmetic here.
export function presentCurrentHealth(report) {
  const health = report?.health;
  if (health?.state === 'observed' && Number.isInteger(health.active) && health.active >= 0 && health.active <= 6) {
    return {label: `稼働 ${health.active} / 6`, active: health.active};
  }
  if (health?.state === 'unknown' && health.reason === 'update_delayed') return {label:'不明（更新遅延）'};
  if (health?.state === 'unknown' && health.reason === 'collection_failed') return {label:'不明（取得失敗）'};
  return {label:'不明（欠測）'};
}
