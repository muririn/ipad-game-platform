import {normalizeLaneLedger} from './continuity-ledger.mjs';
import {occupancy} from '../quality/work-log/occupancy.mjs';

// Route verified Issue work receipts to their existing six slots only. Source
// validation and chronological normalization belong to normalizeLaneLedger.
// CI is not an occupancy input here; do not count the same job per slot.
export function summarizeContinuity(events,start,end){
 if(!Array.isArray(events)||events.length>4000)throw new TypeError('Invalid continuity observations');
 const slots=Array.from({length:6},()=>[]);
 const receipts=new Map(),quarantine=slots.map(()=>new Set());
 const streamKey=e=>JSON.stringify([e.issue,e.stream]);
 for(const e of events){
  if(e?.source!=='issue_work_log'||!Number.isInteger(e.slot)||e.slot<0||e.slot>=6)continue;
  slots[e.slot].push(e);
  if(typeof e.id!=='string')continue;
  if(!receipts.has(e.id))receipts.set(e.id,[]);
  receipts.get(e.id).push(e);
 }
 // A receipt cannot establish distinct work in multiple lanes. For possible
 // cross-lane IDs, reuse the existing normalizer's exact validation per row;
 // malformed, foreign-repository or out-of-range slots carry no authority.
 // Filter only the implicated owned streams, never the whole batch.
 for(const copies of receipts.values()){
  if(new Set(copies.map(e=>e.slot)).size<2)continue;
  const owned=copies.filter(e=>normalizeLaneLedger([e],{slot:e.slot,start,end}).rejected===0);
  if(new Set(owned.map(e=>e.slot)).size<2)continue;
  for(const e of owned)quarantine[e.slot].add(streamKey(e));
 }
 const rows=slots.flatMap((events,slot)=>normalizeLaneLedger(
  events.filter(e=>!quarantine[slot].has(streamKey(e))),{slot,start,end}).rows);
 return occupancy(rows,start,end);
}
