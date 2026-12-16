import {freezePlan} from './contract.mjs';

// Trusted control-plane dependencies only. No browser/SNS input or AWS client.
// The fence must exclude stop/recovery until the mutation settles, and mutation
// must enforce the exact same revision. An uncertain result requires reconciliation.
export async function dispatchReleaseStage({account,cents,revision,withFence,dispatch,clock=Date.now}) {
  let started=false, entered=false, finished=false, active=true;
  const hold=()=>started ? 'UNKNOWN' : 'HOLD';
  try {
    await withFence(async read=>{
      if (!active || entered) return;
      entered=true;
      const snapshot=await read();
      const now=clock();
      if (!active || !Number.isSafeInteger(now) || now<0 ||
          !Number.isSafeInteger(snapshot?.checkedAt) || snapshot.checkedAt>now ||
          now-snapshot.checkedAt>=60000 || snapshot.pending!==false ||
          snapshot.deliveryVerified!==true || snapshot.targetsVerified!==true ||
          snapshot.latch?.state!=='OPEN' || snapshot.latch.revision!==revision) return;
      const month=new Date(now).toISOString().slice(0,7);
      if (snapshot.latch.month!==month ||
          new Date(snapshot.checkedAt).toISOString().slice(0,7)!==month ||
          !freezePlan(account,cents,month,snapshot.latch,snapshot.origin,snapshot.fact).releaseOpen) return;
      started=true;
      const receipt=await dispatch({revision,month});
      finished=receipt?.acknowledged===true && receipt.revision===revision && receipt.month===month;
    });
    return finished ? 'ACKNOWLEDGED' : hold();
  } catch { return hold(); }
  finally { active=false; }
}
