import {createPkceClient,SignInError} from './pkce';
import {createCognitoProofVerifier,productionAuthConfig} from './cognito-proof';
import {createProductionGameApi} from './game-api';

export type BrowserAuthState = 'unavailable'|'pending'|'loggedOut'|'loginFailed'|'loginExpired'|'loginCancelled'|'loginTimedOut'|'sessionEnded'|'authenticated';
export function startBrowserAuth(browser: Window, env: Record<string, unknown>, send:typeof fetch) {
  const url = new URL(browser.location.href);
  const callback = url.pathname === '/auth/callback';
  const stripCallback = () => browser.history.replaceState(null,'','/auth/callback');
  function unavailable() {
    if (callback) {
      try { stripCallback(); } catch { browser.location.replace('/auth/callback'); }
    }
    return null;
  }
  if (env.VITE_GAME_APP_ORIGIN !== url.origin) return unavailable();
  let client;
  try {
    const cfg = productionAuthConfig(url.origin,env.VITE_COGNITO_DOMAIN,env.VITE_COGNITO_ISSUER,env.VITE_COGNITO_CLIENT_ID);
    client = createPkceClient(cfg,{
      send, tab:browser.sessionStorage, replaceUrl:stripCallback,
      verify:createCognitoProofVerifier(cfg,send),
    });
  } catch { return unavailable(); }
  let state: BrowserAuthState = 'loggedOut';
  const sessionEnd = new AbortController();
  const invalidate = (next: 'loggedOut'|'sessionEnded') => {
    state = next;
    client.forgetSession();
    sessionEnd.abort();
  };
  const stateNow = (): BrowserAuthState => {
    if (state === 'authenticated' && !client.accessToken()) invalidate('sessionEnded');
    return state;
  };
  // Own this lifecycle outside React so StrictMode cannot consume a flow twice.
  browser.addEventListener('pagehide',()=>invalidate('loggedOut'));
  let returnedToShelf = false;
  const completion = callback && (url.search || url.hash)
    ? client.complete(url.href).then(() => {
        state = sessionEnd.signal.aborted || returnedToShelf ? 'loggedOut' : 'authenticated';
        if (state === 'authenticated') browser.history.replaceState(null,'','/');
      }).catch((error: unknown) => {
        if (sessionEnd.signal.aborted || returnedToShelf) return;
        client.forgetSession();
        state = error instanceof SignInError && error.code === 'EXPIRED' ? 'loginExpired' :
          error instanceof SignInError && error.code === 'CANCELLED' ? 'loginCancelled' :
          error instanceof SignInError && error.code === 'TIMEOUT' ? 'loginTimedOut' : 'loginFailed';
      })
    : undefined;
  if (completion) state = 'pending';

  return {
    state:stateNow, completion, sessionSignal:sessionEnd.signal,
    api:createProductionGameApi({accessToken:client.accessToken,signal:sessionEnd.signal,invalidate:()=>invalidate('sessionEnded')},send),
    returnToShelf: () => {
      if (state === 'authenticated') return;
      returnedToShelf = true;
      client.forgetSession();
      state = 'loggedOut';
      try { browser.history.replaceState(null,'','/'); }
      catch { browser.location.replace('/'); }
    },
    signIn:async () => {
      try { browser.location.assign(await client.begin()); }
      catch { state = 'loginFailed'; }
    },
    signOut:() => {
      invalidate('loggedOut');
      try { browser.location.replace(client.signOut()); }
      catch { state = 'loginFailed'; }
    },
  };
}
export type BrowserAuth = ReturnType<typeof startBrowserAuth>;
