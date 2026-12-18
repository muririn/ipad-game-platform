import {describe, it, expect, vi} from 'vitest';
import {createPkceClient} from './pkce';
const config = {domain:'https://auth.example.invalid', clientId:'public-client',
  redirectUri:'https://game.example.invalid/auth/callback', logoutUri:'https://game.example.invalid/',
  scopes:['openid','game/read']};
const token = {access_token:'opaque-session', id_token:'opaque-proof', expires_in:120, token_type:'Bearer'};
const reply = (body: unknown = token) => new Response(JSON.stringify(body), {headers:{'content-type':'application/json'}});
function fixture() {
  const map = new Map<string,string>();
  const tab = {getItem:(k:string)=> map.get(k) ?? null,
    setItem:(k:string,v:string)=> {map.set(k,v);}, removeItem:(k:string)=>{map.delete(k);}};
  let tick = 1000000;
  const deps = {tab, now:()=>tick, replaceUrl:vi.fn(),
    send:vi.fn<typeof fetch>(async()=>reply()),
    verify:vi.fn(async ({nonce}:{nonce:string})=>({verifiedNonce:nonce, expiresAtMs:tick+120000}))};
  const client = createPkceClient(config,deps);
  const begin = async () => {
    const url = new URL(await client.begin());
    const callback = config.redirectUri+'?code=only-for-test&state='+url.searchParams.get('state');
    return {url,callback};
  };
  return {client,begin,deps,map,advance:(ms:number)=>{tick+=ms;}};
}
describe('One-time authorization callback', () => {
  it('creates independent secrets, S256, and no durable token; expires before token end',async()=>{
    const {begin,client,deps,map,advance}=fixture();
    const {url,callback}=await begin();
    const q=url.searchParams;
    expect(q.get('response_type')).toBe('code');
    expect(q.get('code_challenge_method')).toBe('S256');
    const data=JSON.parse([...map.values()][0]!);
    expect(new Set([data.nonce,data.verifier,data.state]).size).toBe(3);
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data.verifier));
    expect(q.get('code_challenge')).toBe(btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,''));
    expect(url.href).not.toContain(data.verifier);
    // Simulate top-level Cognito redirect and a new page instance.
    const returned = createPkceClient(config,deps);
    await returned.complete(callback);
    expect(deps.replaceUrl).toHaveBeenCalledWith(config.redirectUri);
    expect(deps.send).toHaveBeenCalledWith(config.domain+'/oauth2/token',
      expect.objectContaining({method:'POST',redirect:'error',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'}));
    expect((deps.send.mock.calls[0]?.[1]?.body as URLSearchParams).get('code_verifier')).toBe(data.verifier);
    expect(map.size).toBe(0);
    expect(client.accessToken()).toBeNull();
    expect(returned.accessToken()).toBe(token.access_token);
    advance(110000);
    expect(returned.accessToken()).toBeNull();
    await expect(returned.complete(callback)).rejects.toMatchObject({code:'FLOW'});
    expect(deps.send).toHaveBeenCalledTimes(1);
  });
  it.each(['&code=duplicate','&state=duplicate','&error=access_denied','#fragment'])('rejects malformed callback %s',async suffix=>{
    const {client,begin,deps,map}=fixture();
    const {callback}=await begin();
    await expect(client.complete(callback+suffix)).rejects.toMatchObject({code:'FLOW'});
    expect(map.size).toBe(0);
    expect(deps.send).not.toHaveBeenCalled();
  });
  it('rejects wrong state, cross-origin redirects, expired and superseded flows',async()=>{
    const {client,begin,deps,advance}=fixture();
    const old=await begin();
    await begin();
    await expect(client.complete(old.callback)).rejects.toMatchObject({code:'FLOW'});
    const wrong=await begin();
    await expect(client.complete(wrong.callback.replace('game.', 'other.'))).rejects.toMatchObject({code:'FLOW'});
    const aged=await begin(); advance(300000);
    await expect(client.complete(aged.callback)).rejects.toMatchObject({code:'EXPIRED'});
    expect(deps.send).not.toHaveBeenCalled();
  });
  it.each([{}, {...token,token_type:'Basic'}, {...token,access_token:'bad token'}, {...token,expires_in:0}, {...token,id_token:null}])('requires a valid token response',async body=>{
    const {client,begin,deps}=fixture();
    deps.send.mockResolvedValueOnce(reply(body));
    await expect(client.complete((await begin()).callback)).rejects.toMatchObject({code:'REJECTED'});
    expect(deps.verify).not.toHaveBeenCalled();
    expect(client.accessToken()).toBeNull();
  });
  it('requires verified nonce and redacts verifier failure messages',async()=>{
    const {client,begin,deps}=fixture();
    deps.verify.mockResolvedValueOnce({verifiedNonce:'wrong',expiresAtMs:8000000});
    await expect(client.complete((await begin()).callback)).rejects.toMatchObject({code:'REJECTED'});
    deps.verify.mockRejectedValueOnce(new Error('sensitive input'));
    await expect(client.complete((await begin()).callback)).rejects.toThrow(/^REJECTED$/);
    expect(client.accessToken()).toBeNull();
  });
  it('signout cancels an in-flight exchange even if an adapter ignores abort',async()=>{
    const {client,begin,deps}=fixture();
    deps.send.mockImplementationOnce(async()=>new Promise<Response>(()=>{}));
    const p=client.complete((await begin()).callback);
    const url=new URL(client.signOut());
    expect(url.pathname).toBe('/logout');
    expect(url.searchParams.get('logout_uri')).toBe(config.logoutUri);
    expect(deps.send.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    await expect(p).rejects.toMatchObject({code:'CANCELLED'});
    expect(client.accessToken()).toBeNull();
  });
  it('propagates timeout during verification and ignores late resolution',async()=>{
    const {client,begin,deps}=fixture();
    const {callback}=await begin();
    let resolve!: (proof: {verifiedNonce:string;expiresAtMs:number}) => void; const pending = new Promise<{verifiedNonce:string;expiresAtMs:number}>(r => { resolve=r; });
    deps.verify.mockImplementationOnce(()=>pending);
    vi.useFakeTimers();
    try {
      const result=expect(client.complete(callback)).rejects.toMatchObject({code:'TIMEOUT'});
      await vi.advanceTimersByTimeAsync(8001);
      await result;
      expect(deps.send.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      resolve({verifiedNonce:deps.verify.mock.calls[0]![0].nonce,expiresAtMs:8000000});
      await Promise.resolve();
      expect(client.accessToken()).toBeNull();
    } finally {vi.useRealTimers();}
  });
  it('clears local session and rejects untrusted configuration',async()=>{
    const {client,begin,deps}=fixture();
    await client.complete((await begin()).callback);
    client.signOut();
    expect(client.accessToken()).toBeNull();
    expect(()=>createPkceClient({...config,domain:'http://auth.invalid'},deps)).toThrow('CONFIG');
    expect(()=>createPkceClient({...config,logoutUri:'https://elsewhere.invalid'},deps)).toThrow('CONFIG');
  });
});
