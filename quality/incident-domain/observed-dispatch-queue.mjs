import {envelope, uuid} from './incident.ts';
import {matchIssue, readPointer} from './wire.ts';

function makeIssueObservation({destination,trustedRead}) {
  const expected=Object.freeze({...destination});
  return async ({claim,issueNumber})=>{
    const p=claim?.payload;
    const pointer=readPointer(JSON.stringify({version:1,fingerprint:p?.fingerprint,generation:claim?.generation}));
    if (!pointer||typeof p.correlationId!=='string'||p.correlationId.length!==36||!uuid.test(p.correlationId)||
      p.occurrences!==pointer.generation||!['server-observed','client-reported'].includes(p.confidence))return false;
    const [,code,severity]=pointer.fingerprint.split(':');
    const body=envelope(pointer.fingerprint,{signal:{code,severity},seen:pointer.generation,
      backendObserved:p.confidence==='server-observed',correlationId:p.correlationId}).issue.body;
    try {
      const snapshot=await trustedRead();
      const m=matchIssue(expected,p.correlationId,snapshot);
      if(!m.complete||m.matches.length!==1||m.matches[0].number!==issueNumber)return false;
      const rows=snapshot.pages.flat().filter(r=>r.issueNumber===issueNumber);
      const row=rows[0];
      return rows.length===1&&row.pullRequest===false&&row.authorId===expected.botUserId&&
        row.appId===expected.appId&&row.body===body;
    }catch{return false;}
  };
}

/**
 * Additive readback-only queue facade. Give a dispatcher this facade, not the
 * raw store. Only trusted application wiring supplies the authenticated reader.
 * The facade neither mutates GitHub nor treats a reconcile-only link as proof.
 */
export function makeObservedDispatchQueue({queue, destination, trustedRead}) {
  if (!queue || typeof trustedRead!=='function') throw new TypeError('missing observation wiring');
  const linked = new WeakMap();
  const observe = makeIssueObservation({destination, trustedRead});
  return Object.freeze({
    claim:()=>queue.claim(),
    async reconcile(claim, scan) {
      const status=await queue.reconcile(claim,scan);
      if(status.state==='linked') linked.set(claim,status.issue);
      else linked.delete(claim);
      return status;
    },
    async acknowledge(claim) {
      const issueNumber=linked.get(claim);
      if(issueNumber===undefined)return false;
      linked.delete(claim);
      return await observe({claim,issueNumber}) && await queue.acknowledge(claim);
    },
    release(claim) {
      linked.delete(claim);
      return queue.release(claim);
    },
  });
}
