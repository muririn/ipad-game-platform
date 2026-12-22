import {URL} from 'node:url';
import {afterEach,expect,it,vi} from 'vitest';
import {startBrowserAuth} from './browser-auth';

const origin='https://fixture.example.com';
const env={
  VITE_GAME_APP_ORIGIN:origin,
  VITE_COGNITO_DOMAIN:'https://fixture-auth.auth.ap-northeast-1.amazoncognito.com',
  VITE_COGNITO_ISSUER:'https://cognito-idp.ap-northeast-1.amazonaws.com/ap-northeast-1_Synthetic',
  VITE_COGNITO_CLIENT_ID:'12345678901234567890123456',
};
function browser(path, tab){
  return Object.assign(new globalThis.EventTarget(), {
    location:{href:origin+path,assign:vi.fn(),replace:vi.fn()},
    history:{replaceState:vi.fn()},sessionStorage:tab,
  });
}
async function setup(){
  const values=new Map();
  const tab={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  const send=vi.fn(async()=>new Promise(()=>{}));
  const initial=browser('/',tab);
  const login=startBrowserAuth(initial,env,send);
  await login.signIn();
  const authorize=new URL(initial.location.assign.mock.calls[0][0]);
  return {tab,send,values,state:authorize.searchParams.get('state')};
}
async function rejectApi(auth,send,previous){
  await expect(auth.api.putSave({serialized:'{}'})).rejects.toThrow(/^AUTH_REQUIRED$/);
  expect(send).toHaveBeenCalledTimes(previous);
}
afterEach(()=>vi.useRealTimers());
it('recognizes only a correlated provider cancellation, scrubs callback, never sends, and allows retry',async()=>{
  const f=await setup();
  const at=browser('/auth/callback?error=access_denied&error_description=raw-provider-text&state='+f.state,f.tab);
  const auth=startBrowserAuth(at,env,f.send);
  await auth.completion;
  expect(auth.state()).toBe('loginCancelled');
  expect(at.history.replaceState).toHaveBeenCalledOnce();
  expect(at.history.replaceState).toHaveBeenCalledWith(null,'','/auth/callback');
  expect(f.values.size).toBe(0);
  await rejectApi(auth,f.send,0);
  auth.returnToShelf();
  expect(auth.state()).toBe('loggedOut');
  expect(at.history.replaceState).toHaveBeenLastCalledWith(null,'','/');
  await auth.signIn();
  expect(new URL(at.location.assign.mock.calls[0][0]).searchParams.get('state')).not.toBe(f.state);
});
it('treats wrong state as generic and rejects an expired exact callback before token exchange',async()=>{
  const first=await setup();
  const wrong=startBrowserAuth(browser('/auth/callback?error=access_denied&state=wrong',first.tab),env,first.send);
  await wrong.completion;
  expect(wrong.state()).toBe('loginFailed');
  await rejectApi(wrong,first.send,0);
  vi.useFakeTimers();
  const f=await setup();
  await vi.advanceTimersByTimeAsync(300000);
  const auth=startBrowserAuth(browser('/auth/callback?code=fixture&state='+f.state,f.tab),env,f.send);
  await auth.completion;
  expect(auth.state()).toBe('loginExpired');
  await rejectApi(auth,f.send,0);
});
it('sends a single token request and never retries following timeout or explicit exit',async()=>{
  vi.useFakeTimers();
  const f=await setup();
  const a=startBrowserAuth(browser('/auth/callback?code=fixture&state='+f.state,f.tab),env,f.send);
  expect(a.state()).toBe('pending');
  await vi.advanceTimersByTimeAsync(8000);
  await a.completion;
  expect(a.state()).toBe('loginTimedOut');
  expect(f.send.mock.calls[0][1].signal.aborted).toBe(true);
  await rejectApi(a,f.send,1);
  const other=await setup();
  const b=browser('/auth/callback?code=fixture&state='+other.state,other.tab);
  const second=startBrowserAuth(b,env,other.send);
  second.returnToShelf();
  await second.completion;
  expect(second.state()).toBe('loggedOut');
  expect(other.send.mock.calls[0][1].signal.aborted).toBe(true);
  await rejectApi(second,other.send,1);
  expect(b.history.replaceState).toHaveBeenLastCalledWith(null,'','/');
});

async function pendingCallback(){
  const f=await setup();
  let reply;
  f.send.mockImplementationOnce(()=>new Promise(resolve=>{reply=resolve;}));
  const at=browser('/auth/callback?code=fixture&state='+f.state,f.tab);
  const auth=startBrowserAuth(at,env,f.send);
  expect(auth.state()).toBe('pending');
  expect(f.values.size).toBe(0);
  return {...f,at,auth,reply};
}
it('does not restart the exchange on hide, show, or pageshow during the callback',async()=>{
  const {at,auth,send,reply}=await pendingCallback();
  at.document=Object.assign(new globalThis.EventTarget(),{hidden:true});
  at.document.dispatchEvent(new globalThis.Event('visibilitychange'));
  at.document.hidden=false;
  at.document.dispatchEvent(new globalThis.Event('visibilitychange'));
  at.dispatchEvent(new globalThis.Event('pageshow'));
  expect(auth.state()).toBe('pending');
  expect(send.mock.calls[0][1].signal.aborted).toBe(false);
  await rejectApi(auth,send,1);
  reply(new globalThis.Response(null,{status:400}));
  await auth.completion;
  expect(auth.state()).toBe('loginFailed');
  expect(send).toHaveBeenCalledTimes(1);
});
it('stays signed out after leaving a pending callback even if exchange replies late',async()=>{
  const {at,auth,send,reply}=await pendingCallback();
  at.dispatchEvent(new globalThis.Event('pagehide'));
  at.dispatchEvent(new globalThis.Event('pageshow'));
  await auth.completion;
  expect(send.mock.calls[0][1].signal.aborted).toBe(true);
  reply(globalThis.Response.json({access_token:'fixture.only.token',id_token:'another.fake.token',expires_in:3600,token_type:'Bearer'}));
  await Promise.resolve();
  expect(auth.state()).toBe('loggedOut');
  await rejectApi(auth,send,1);
  expect(at.history.replaceState.mock.calls).toEqual([[null,'','/auth/callback']]);
});
