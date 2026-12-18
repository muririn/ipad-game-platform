const levels=new Set(['chromium_fixture','apple_safari_device','ipad_home_screen_device']);
const sources=new Set(['provider_current_pointer','approved_served_artifact']);
const atom=s=>typeof s==='string'&&/^[A-Za-z0-9._-]{1,160}$/.test(s);
const oid=s=>typeof s==='string'&&/^[0-9a-f]{40}$/.test(s);
const millis=n=>Number.isSafeInteger(n)&&n>0;
const versionNumber=n=>Number.isSafeInteger(n)&&n>0;
const hold=reason=>({allow:false,reason});

export function evaluateTrial({want,before,after,version,deploy,live,qa,now}={}) {
 if(!want||!atom(want.site)||!atom(want.version)||!oid(want.commit)||!levels.has(want.require)||!millis(now))return hold('bad_intent');
 if(!before||!after||before.site!==want.site||after.site!==want.site)return hold('different_project');
 if(before.scope!=='owner-only'||after.scope!=='owner-only')return hold('audience_not_verified');
 if(![before,after].every(s=>atom(s.revision)&&versionNumber(s.saved)&&millis(s.updated)&&millis(s.readAt)&&s.updated<=s.readAt&&s.readAt<=now)||
    before.readAt>after.readAt||now-before.readAt>120_000||before.revision!==after.revision||
    before.updated!==after.updated||before.saved!==after.saved)return hold('changed_or_stale_read');
 if(version?.site!==want.site||version?.id!==want.version||version?.commit!==want.commit)return hold('saved_version_mismatch');
 if(!atom(version.deployment)||!deploy||deploy.type!=='publish')return hold('saved_only');
 if(deploy.site!==want.site||deploy.version!==want.version||deploy.id!==version.deployment)return hold('deployment_binding_mismatch');
 if(deploy.status==='failed')return hold('publish_failed');
 if(deploy.status!=='succeeded')return hold('publish_not_ready');
 if(!sources.has(live?.kind)||live.site!==want.site||!millis(live.readAt)||
    live.readAt<before.readAt||live.readAt>after.readAt)return hold('live_version_unverified');
 if(live.version!==want.version||live.commit!==want.commit||live.deployment!==deploy.id)return hold('previous_or_other_live_version');
 if(!qa||qa.site!==want.site||qa.version!==want.version||qa.commit!==want.commit||
    qa.level!==want.require||qa.status!=='pass'||!millis(qa.at)||qa.at>now)return hold('insufficient_or_other_qa');
 if(want.require!=='chromium_fixture'&&(!millis(deploy.completedAt)||deploy.completedAt>live.readAt||
    qa.deployment!==deploy.id||qa.at<deploy.completedAt))return hold('device_qa_not_on_live_deployment');
 return {allow:true,reason:'matching_live_and_qa',site:want.site,version:want.version,checkedAt:now};
}
