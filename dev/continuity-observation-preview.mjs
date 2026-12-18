import {normalizeLaneLedger} from './continuity-ledger.mjs';

const maxReceipts=4_000;
const source='issue_work_log';
const receiptId=x=>typeof x==='string'&&/^[a-zA-Z0-9._-]{1,80}$/.test(x);
const keys=['repository','source','slot','issue','kind','at','id','stream'];
function pack(x){
 const fields=Object.fromEntries(keys.map(k=>[k,x[k]]));
 if(x.kind==='stop')fields.reason=x.reason;
 if(x.kind==='ready_start'||x.kind==='ready_end')fields.independent=true;
 return JSON.stringify(fields);
}
const uniq=rows=>[...new Set(rows.map(pack))].sort();
const unpack=xs=>Object.freeze(xs.map(x=>Object.freeze(JSON.parse(x))));
const hold=(state,reason)=>({kind:'hold',reason,state});

// The caller must already have authenticated the exact observation source and
// the complete cutoff. This is not authentication, persistence or CAS.
// A typed hold cannot update a checkpoint. diagnosticRows are never a commit.
export function previewContinuityBatch(current,batch){
 try {
  if(!current||!Array.isArray(current.rows)||current.rows.length>maxReceipts||
     !batch||batch.complete!==true||!receiptId(batch.id)||!Array.isArray(batch.rows)||
     batch.rows.length>maxReceipts)return hold(current,'invalid_or_incomplete_batch');
  const window={start:batch.from,end:batch.cutoff};
  normalizeLaneLedger([],{slot:0,...window}); // Same strict UTC and max span.
  if(batch.rows.some(r=>r?.source!==source||
     !Number.isInteger(r.slot)||r.slot<0||r.slot>=6||r.at<batch.from||r.at>batch.cutoff||
     normalizeLaneLedger([r],{slot:r.slot,...window}).rejected!==0))
   return hold(current,'invalid_observation_receipt');
  const incoming=uniq(batch.rows);
  if(batch.cutoff===current.cutoff){
   if(current.last?.id!==batch.id||current.last.from!==batch.from)
    return hold(current,'conflicting_replay');
   if(JSON.stringify(current.last.receipts)===JSON.stringify(incoming))
    return {kind:'accepted',replay:true,state:current};
   const known=new Map();
   for(const r of current.rows){
    if(!known.has(r.id))known.set(r.id,new Set());
    known.get(r.id).add(pack(r));
   }
   const variants=incoming.filter(s=>{
    const r=JSON.parse(s);return known.has(r.id)&&!known.get(r.id).has(s);
   });
   const result=hold(current,'conflicting_replay');
   if(variants.length&&current.rows.length+variants.length<=maxReceipts)
    result.diagnosticRows=Object.freeze([...current.rows,...unpack(variants)]);
   return result;
  }
  if(batch.from!==current.cutoff)return hold(current,'unlinked_cutoff');
  const combined=[...new Set([...current.rows.map(pack),...incoming])].sort();
  if(combined.length>maxReceipts)return hold(current,'receipt_capacity_exceeded');
  const last=Object.freeze({id:batch.id,from:batch.from,receipts:Object.freeze(incoming)});
  return {kind:'accepted',replay:false,state:Object.freeze({
   cutoff:batch.cutoff,rows:unpack(combined),last,
  })};
 }catch{
  return hold(current,'invalid_or_incomplete_batch');
 }
}
