// Keep wall-clock health outside the existing work-log occupancy calculation.
export const freshnessLimitMs=40*60*1000;
const dayCapacity=6*24*60*60;
const ms=n=>Number.isSafeInteger(n)&&n>=0;
const slot=x=>x==='busy'||x==='idle';
const healthy=(s,t)=>s.latestFetch==='complete'&&s.lastObservation!==null&&
  t-s.lastObservation.at<=freshnessLimitMs&&t-s.lastSuccessfulFetchAt<=freshnessLimitMs;
export function initialFreshness(){
 return {at:null,lastObservation:null,lastSuccessfulFetchAt:null,latestFetch:'none',outageSince:null,
  lastRecovery:null,display:{state:'unknown',reason:'not_observed'},notice:null};
}
export function dailyCoverage(measuredSlotSeconds){
 if(!Number.isSafeInteger(measuredSlotSeconds)||measuredSlotSeconds<0||measuredSlotSeconds>dayCapacity)
  return {expectedSlotSeconds:dayCapacity,measuredSlotSeconds:null,unmeasuredSlotSeconds:null,coverage:null};
 return {expectedSlotSeconds:dayCapacity,measuredSlotSeconds,
  unmeasuredSlotSeconds:dayCapacity-measuredSlotSeconds,coverage:measuredSlotSeconds/dayCapacity};
}
export function reduceFreshness(previous,event){
 if(!previous||!ms(event?.at)||!['fetched','fetch_failed','tick'].includes(event.type)||
    (previous.at!==null&&event.at<previous.at))return {state:previous,accepted:false,display:{state:'unknown',reason:'invalid_clock_or_event'}};
 if(!['none','complete','incomplete','failed'].includes(previous.latestFetch)||
    (previous.latestFetch==='incomplete'&&previous.lastSuccessfulFetchAt===null)||
    (previous.latestFetch==='none'&&previous.lastSuccessfulFetchAt!==null))
  return {state:previous,accepted:false,display:{state:'unknown',reason:'invalid_persisted_observation'}};
 const prior=previous.lastObservation;
 if((prior===null&&previous.latestFetch==='complete')||
    (prior!==null&&(!ms(prior?.at)||!ms(previous.at)||!ms(previous.lastSuccessfulFetchAt)||
     prior.at>previous.lastSuccessfulFetchAt||previous.lastSuccessfulFetchAt>previous.at||!Array.isArray(prior?.slots)||prior.slots.length!==6||
     !Array.from(prior.slots).every(slot))))
  return {state:previous,accepted:false,display:{state:'unknown',reason:'invalid_persisted_observation'}};
 if((previous.outageSince!==null&&(!ms(previous.outageSince)||!ms(previous.at)||previous.outageSince>previous.at))||
    (previous.lastRecovery!==null&&(!ms(previous.lastRecovery?.at)||!ms(previous.lastRecovery?.durationMs)||
     !ms(previous.at)||previous.lastRecovery.durationMs>previous.lastRecovery.at||previous.lastRecovery.at>previous.at||
     (previous.outageSince!==null&&previous.lastRecovery.at>previous.outageSince))))
  return {state:previous,accepted:false,display:{state:'unknown',reason:'invalid_persisted_observation'}};
 const t=event.at;
 const next={...previous,at:t,notice:null};
 const expired=previous.latestFetch==='complete'&&previous.lastObservation!==null?
  Math.min(previous.lastObservation.at,previous.lastSuccessfulFetchAt)+freshnessLimitMs+1:null;
 const inferredGap=previous.outageSince===null&&expired!==null&&expired<=t;
 if(inferredGap)next.outageSince=expired;
 if(event.type==='fetch_failed')next.latestFetch='failed';
 else if(event.type==='fetched'){
  next.lastSuccessfulFetchAt=t;
  const x=event.observation;
  if(!ms(x?.at)||x.at>t||(next.lastObservation&&x.at<next.lastObservation.at)||
     !Array.isArray(x?.slots)||x.slots.length!==6||!Array.from(x.slots).every(slot)){
   next.latestFetch='incomplete';
  }else if(next.lastObservation&&x.at===next.lastObservation.at&&
     x.slots.some((value,i)=>value!==next.lastObservation.slots[i])){
   next.latestFetch='incomplete';
  }else{
   next.latestFetch='complete';
   next.lastObservation={at:x.at,slots:[...x.slots]};
  }
 }
 const fresh=healthy(next,t);
 const recoveryEvidence=next.outageSince===null||(event.type==='fetched'&&fresh&&
   next.lastObservation.at>=next.outageSince&&
   (previous.lastObservation===null||next.lastObservation.at>previous.lastObservation.at));
 if(fresh&&recoveryEvidence){
  next.display={state:'observed',active:next.lastObservation.slots.filter(x=>x==='busy').length};
  if(next.outageSince!==null){
   next.lastRecovery={at:t,durationMs:t-next.outageSince};
   next.notice={kind:'recovered',...next.lastRecovery};
  }
  next.outageSince=null;
 }else{
  let reason='not_observed';
  if(fresh)reason='awaiting_new_observation';
  else if(next.latestFetch==='failed')reason='collection_failed';
  else if(next.latestFetch==='incomplete')reason='missing_or_invalid_observation';
  else if(next.lastObservation!==null)reason='update_delayed';
  next.display={state:'unknown',reason}; // An unknown sample never has active=0.
  if(next.outageSince===null){
   const deadline=reason==='update_delayed'?
    Math.min(next.lastObservation.at,next.lastSuccessfulFetchAt)+freshnessLimitMs+1:t;
   next.outageSince=deadline;
   next.notice={kind:'outage',since:deadline,reason};
  }else if(inferredGap)next.notice={kind:'outage',since:expired,reason};
 }
 return {state:next,accepted:true,display:next.display};
}
