import {beforeAll,describe,expect,it,vi} from 'vitest';
import {createCognitoProofVerifier,productionAuthConfig} from './cognito-proof';
import {startBrowserAuth} from './browser-auth';

const issuer='https://cognito-idp.ap-northeast-1.amazonaws.com/ap-northeast-1_Fixture';
const domain='https://ipad-fixture.auth.ap-northeast-1.amazoncognito.com';
const origin='https://app.example.invalid';
const clientId='FixtureClient';
const subject='d020fedd-cbc8-4402-89fa-58271f1eff3d';
const nonce='k'.repeat(43);
const time=1_800_000_000_000;
const scope='openid ipad-game-api/read ipad-game-api/write';
const algorithm={name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,
  publicExponent:new Uint8Array([1,0,1])};
const encode = (value:unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const text = new TextEncoder();
let signers:CryptoKeyPair[];
let jwks:JsonWebKey[];
beforeAll(async()=>{
  signers=await Promise.all([0,1].map(()=>crypto.subtle.generateKey(algorithm,true,['sign','verify'])));
  jwks=await Promise.all(signers.map(async (pair,index)=>({...await crypto.subtle.exportKey('jwk',pair.publicKey),
    kid:'kid'+index,alg:'RS256',use:'sig'})));
});
async function sign(index:number, payload:Record<string,unknown>, header:Record<string,unknown>={}) {
  const body=encode({alg:'RS256',kid:'kid'+index,...header})+'.'+encode(payload);
  const signature=await crypto.subtle.sign(algorithm,signers[index]!.privateKey,text.encode(body));
  return body+'.'+Buffer.from(signature).toString('base64url');
}
async function tokens(a:Record<string,unknown>={},i:Record<string,unknown>={},now=time) {
  const common={sub:subject,iss:issuer,exp:Math.floor(now/1000)+600,iat:Math.floor(now/1000)};
  const [accessToken,idToken]=await Promise.all([
    sign(0,{...common,client_id:clientId,scope,token_use:'access',...a}),
    sign(1,{...common,aud:clientId,nonce,token_use:'id',...i}),
  ]);
  return {accessToken,idToken};
}
const mockKeys=() => vi.fn<typeof fetch>(async()=>Response.json({keys:jwks}));
const proof=()=>createCognitoProofVerifier({issuer,clientId}, mockKeys(),()=>time);

describe('bounded Cognito proof verification with generated synthetic keys',()=>{
  it('requires two valid signatures, exact nonce, scope and expected endpoints',async()=>{
    const send=mockKeys();
    const verify=createCognitoProofVerifier({issuer,clientId},send,()=>time);
    const signal=new AbortController().signal;
    await expect(verify({...await tokens(),nonce,signal})).resolves.toEqual({
      verifiedNonce:nonce,expiresAtMs:time+600_000,
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(issuer+'/.well-known/jwks.json',
      {method:'GET',cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal});
  });
  it.each([
    [{iss:'https://other.invalid'},{}],[{client_id:'wrong'},{}],[{}, {aud:['FixtureClient']}],
    [{token_use:'id'},{}],[{}, {nonce:'wrong'}],[{scope:'openid ipad-game-api/read'},{}],
    [{aud:'unexpected'},{}],[{}, {sub:'d020fedd-cbc8-4402-89fa-58271f1eff3e'}],
    [{exp:time/1000},{}],[{}, {iat:time/1000+31}],[{nbf:time/1000+1},{}],[{}, {at_hash:'bad'}],
  ])('refuses a signed token pair outside the production contract',async(a,i)=>{
    await expect(proof()({...await tokens(a,i),nonce,signal:new AbortController().signal})).rejects.toThrow(/^INVALID_PROOF$/);
  });
  it('rejects a tampered signature and unknown key metadata without trusting it',async()=>{
    const pair=await tokens();
    const signal=new AbortController().signal;
    await expect(proof()({...pair,idToken:pair.idToken.replace(/\.[^.]+$/,'.'+ 'A'.repeat(342)),nonce,signal}))
      .rejects.toThrow(/^INVALID_PROOF$/);
    const send=mockKeys();
    const malformed=await sign(1,{},{jku:'https://attacker.invalid'});
    await expect(createCognitoProofVerifier({issuer,clientId},send)({...pair,idToken:malformed,nonce,signal}))
      .rejects.toThrow('INVALID_PROOF');
    expect(send).not.toHaveBeenCalled();
  });
  it('rejects oversized JWKS bodies and ambiguous keys',async()=>{
    const pair=await tokens();
    for (const doc of [{keys:[...jwks,jwks[0]]},{keys:jwks,padding:'x'.repeat(32_768)}]) {
      const verify=createCognitoProofVerifier({issuer,clientId},async()=>Response.json(doc),()=>time);
      await expect(verify({...pair,nonce,signal:new AbortController().signal})).rejects.toThrow('INVALID_PROOF');
    }
  });
  it('fails closed on off-region, alias and non-TLS configuration',()=>{
    expect(()=>productionAuthConfig(origin,domain,issuer,clientId)).not.toThrow();
    for (const host of ['https://app.example.invalid:8888','http://app.example.invalid','https://localhost']) {
      expect(()=>productionAuthConfig(host,domain,issuer,clientId)).toThrow();
    }
    expect(()=>productionAuthConfig(origin,domain+'/extra',issuer,clientId)).toThrow();
    expect(()=>productionAuthConfig(origin,domain,issuer.replace('ap-northeast-1','ap-northeast-2'),clientId)).toThrow();
  });
});

function newBrowser(href:string, store=new Map<string,string>()) {
  const listeners=new Map<string,EventListener>();
  const core={
    location:{href,assign:vi.fn(),replace:vi.fn()},
    history:{replaceState:vi.fn()},
    sessionStorage:{getItem:(key:string)=>store.get(key)??null,setItem:(key:string,value:string)=>store.set(key,value),
      removeItem:(key:string)=>store.delete(key)},
    addEventListener:(key:string,listener:EventListener)=>listeners.set(key,listener),
  };
  return {core,listeners,store,browser:core as unknown as Window};
}
const env={VITE_GAME_APP_ORIGIN:origin,VITE_COGNITO_CLIENT_ID:clientId,
  VITE_COGNITO_DOMAIN:domain,VITE_COGNITO_ISSUER:issuer};
describe('browser callback & authenticated routes',()=>{
  it('redacts an unconfigured callback immediately and performs no requests',()=>{
    const {core,browser}=newBrowser(origin+'/auth/callback?code=fixture');
    const send=mockKeys();
    expect(startBrowserAuth(browser,{},send)).toBeNull();
    expect(core.history.replaceState).toHaveBeenCalledWith(null,'','/auth/callback');
    expect(send).not.toHaveBeenCalled();
  });
  it('redeems once, sends only an access token to fixed same-origin routes and kills the session on pagehide',async()=>{
    const entry=newBrowser(origin+'/');
    const send=vi.fn<typeof fetch>();
    const auth=startBrowserAuth(entry.browser,env,send)!;
    expect(auth.state()).toBe('loggedOut');
    await expect(auth.api.getSave()).rejects.toThrow('AUTH_REQUIRED');
    await auth.signIn();
    const authorize=new URL(entry.core.location.assign.mock.calls[0]?.[0]);
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    const pair=await tokens({}, {nonce:authorize.searchParams.get('nonce')}, Date.now());
    const callback=newBrowser(origin+'/auth/callback?code=synthetic&state='+authorize.searchParams.get('state'),entry.store);
    send.mockImplementation(async(url)=>{
      if (url===domain+'/oauth2/token') return Response.json({
        access_token:pair.accessToken,id_token:pair.idToken,expires_in:600,token_type:'Bearer',refresh_token:'discarded',
      });
      if (url===issuer+'/.well-known/jwks.json') return Response.json({keys:jwks});
      if (url==='/api/games/breakout/save') return Response.json(null);
      throw new Error('unconfigured fixture route');
    });
    const returned=startBrowserAuth(callback.browser,env,send)!;
    expect(callback.core.history.replaceState).toHaveBeenCalledWith(null,'','/auth/callback');
    expect(returned.state()).toBe('pending');
    await expect(returned.completion).resolves.toBeUndefined();
    expect(returned.state()).toBe('authenticated');
    expect(entry.store.size).toBe(0);
    expect(callback.core.history.replaceState).toHaveBeenLastCalledWith(null,'','/');
    await expect(returned.api.getSave()).resolves.toBeNull();
    expect(send).toHaveBeenLastCalledWith('/api/games/breakout/save',expect.objectContaining({
      headers:{Authorization:'Bearer '+pair.accessToken},mode:'same-origin',redirect:'error',credentials:'omit',cache:'no-store',
    }));
    await expect(returned.api.finishRun('../../unsafe',{frames:0,inputs:[]})).rejects.toThrow('API_UNAVAILABLE');
    expect(send).toHaveBeenCalledTimes(3);
    callback.listeners.get('pagehide')?.(new Event('pagehide'));
    expect(returned.state()).toBe('loggedOut');
    await expect(returned.api.getSave()).rejects.toThrow('AUTH_REQUIRED');
    expect(send).toHaveBeenCalledTimes(3);
  });
});
