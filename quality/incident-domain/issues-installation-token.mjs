// This adapter does not read credentials, sign JWTs, or make network requests.
const FULL_NAME = 'muririn/ipad-game-platform';
const REPOSITORY_ID = 1499292716;
const fail = (code) => { throw new Error(code); };
const validId = id => Number.isSafeInteger(id) && id > 0;
export function createInstallationTokenAdapter({appId,installationId,issuer,getAppCredential,transport,now=Date.now}) {
  const repositoryId = REPOSITORY_ID;
  if (![appId,installationId].every(validId) || issuer!==String(appId)) fail('INVALID_PIN');
  async function call(request) {
    try { return await transport(request); } catch { fail('TRANSPORT_FAILED'); }
  }
  return async function issue() {
    let credential;
    try { credential = await getAppCredential({issuer}); } catch { fail('APP_CREDENTIAL_UNAVAILABLE'); }
    if (typeof credential!=='string'||!credential) fail('APP_CREDENTIAL_UNAVAILABLE');
    const found = await call({method:'GET',path:'/repos/muririn/ipad-game-platform/installation',credential});
    if (found?.id!==installationId || found?.app_id!==appId) fail('INSTALLATION_MISMATCH');
    const result = await call({method:'POST',path:'/app/installations/'+installationId+'/access_tokens',credential,body:{
      repository_ids:[repositoryId],permissions:{issues:'write'},
    }});
    const expires=Date.parse(result?.expires_at), current=now();
    if(typeof result?.token!=='string'||!result.token||!Number.isFinite(current)||!Number.isFinite(expires)||expires<=current||expires>current+3600_000) fail('TOKEN_RESPONSE_INVALID');
    if (result.permissions?.issues !== 'write' ||
        Object.entries(result.permissions).some(([key,value])=>key==='issues' ? value!=='write' : key!=='metadata'||value!=='read')) fail('TOKEN_PERMISSION_MISMATCH');
    if(result.repository_selection==='all'||(result.repositories!==undefined&&(!Array.isArray(result.repositories)||result.repositories.length!==1||result.repositories[0]?.id!==repositoryId||result.repositories[0]?.full_name!==FULL_NAME))) fail('TOKEN_REPOSITORY_MISMATCH');
    const scope = await call({method:'GET',path:'/installation/repositories?per_page=2',credential:result.token});
    const repo = Array.isArray(scope?.repositories) ? scope.repositories[0] : null;
    if(scope?.total_count!==1||scope?.repositories?.length!==1||repo?.id!==repositoryId||repo?.full_name!==FULL_NAME||repo?.private!==true) fail('REPOSITORY_MISMATCH');
    return {token:result.token,expiresAt:new Date(expires).toISOString()};
  };
}
