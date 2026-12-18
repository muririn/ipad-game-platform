import {evaluateTrial} from './trial-binding.mjs';

// Only the trusted reader may construct this argument. It is not proof of
// authorization by itself and must never be accepted from the report payload.
export function evaluateAuthenticatedTrial(snapshot, attestation) {
 const live=snapshot?.live;
 const site=snapshot?.want?.site;
 if(!attestation || attestation.authorized!==true || attestation.audienceVerified!==true ||
   attestation.audience!=='owner-only' || attestation.site!==site ||
   attestation.observedAt!==live?.readAt) return {allow:false,reason:'live_authority_unverified'};
 const catalog=attestation.catalog;
 if(typeof snapshot?.want?.catalogKey!=='string' || !/^[a-z0-9-]{1,64}$/.test(snapshot.want.catalogKey) ||
   catalog?.key!==snapshot.want.catalogKey || catalog.site!==site)
  return {allow:false,reason:'different_title'};
 if(live?.kind==='provider_current_pointer') {
  if(attestation.source!=='authenticated_sites_current_pointer' || attestation.current!==true)
   return {allow:false,reason:'live_authority_unverified'};
 } else if(live?.kind==='approved_served_artifact') {
  if(attestation.source!=='authenticated_served_artifact' || attestation.current!==true ||
    attestation.cacheBypassed!==true || attestation.exactBinding!==true)
   return {allow:false,reason:'live_authority_unverified'};
 } else return {allow:false,reason:'live_authority_unverified'};
 if(snapshot.want.require!=='chromium_fixture' &&
   (attestation.deploymentId!==snapshot.deploy?.id ||
    attestation.deployedAt!==snapshot.deploy?.completedAt ||
    !Number.isSafeInteger(attestation.deployedAt) || attestation.deployedAt<=0))
  return {allow:false,reason:'deployment_authority_unverified'};
 return evaluateTrial(snapshot);
}
