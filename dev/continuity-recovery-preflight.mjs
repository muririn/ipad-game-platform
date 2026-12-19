// Pure #220 recovery preflight. Caller authenticates and scopes the snapshot.
const repo='muririn/ipad-game-platform';
const token=x=>typeof x==='string'&&/^[a-zA-Z0-9._-]{1,80}$/.test(x);
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const hold=reason=>({kind:'hold',reason});
export function preflightDispatchRecovery({trigger,lease,snapshot,now,maxAge,grace}={}){
 if(trigger!=='scheduled_reconcile')return hold('wake_hint_only');
 if(!lease||lease.repository!==repo||!integer(lease.revision)||!integer(lease.epoch)||
    ![lease.role,lease.assignment,lease.workItem].every(token)||!integer(now)||!integer(maxAge)||!integer(grace))
  return hold('invalid_scope');
 if(!snapshot||snapshot.complete!==true||snapshot.current!==true||!integer(snapshot.version)||
    !['repository','role','assignment','workItem','epoch','revision'].every(k=>snapshot[k]===lease[k]))
  return hold('missing_or_wrong_observation');
 if(!integer(snapshot.asOf)||snapshot.asOf>now||now-snapshot.asOf>maxAge)return hold('stale_observation');
 if(snapshot.terminal!==null)return hold('terminal_or_unknown');
 if(snapshot.started!==null)return hold('started_or_unknown');
 if(lease.phase!=='acknowledged'||!integer(snapshot.accepted)||snapshot.accepted>snapshot.asOf||
    snapshot.asOf-snapshot.accepted<grace)return hold('acceptance_unconfirmed');
 if(snapshot.recoveryKey!==null)return hold('duplicate_or_unknown_key');
 return Object.freeze({kind:'recovery_candidate',expectedRevision:lease.revision,
  expectedObservationVersion:snapshot.version,key:[lease.role,lease.workItem,lease.assignment,lease.epoch].join('/')});
}