import {expect, it, vi} from 'vitest';
import {startBrowserAuth} from './browser-auth';

const mock = vi.hoisted(() => ({client: undefined}));
vi.mock('./pkce', () => ({createPkceClient: () => mock.client}));
vi.mock('./cognito-proof', () => ({
  productionAuthConfig: () => ({}),
  createCognitoProofVerifier: () => () => {},
}));

async function fixture(path = '/auth/callback?code=fixture&state=fixture') {
  let token = 'fixture.only.token';
  const forgetSession = vi.fn(() => { token = null; });
  mock.client = {
    accessToken: () => token,
    complete: async () => {},
    forgetSession,
    signOut: () => '/logout-fixture',
  };
  const origin = 'https://game.example.test';
  const browser = Object.assign(new globalThis.EventTarget(), {
    location: {href: origin + path, replace: vi.fn()},
    history: {replaceState: vi.fn()},
    sessionStorage: {},
  });
  const send = vi.fn(async () => new globalThis.Response(null, {status: 401}));
  const auth = startBrowserAuth(browser, {VITE_GAME_APP_ORIGIN: origin}, send);
  await auth.completion;
  return {auth, browser, forgetSession, send, expire: () => { token = null; }};
}

it('distinguishes token expiry without sending or persisting a save', async () => {
  const {auth, expire, forgetSession, send} = await fixture();
  expect(auth.state()).toBe('authenticated');
  expire();
  expect(auth.state()).toBe('sessionEnded');
  await expect(auth.api.putSave({serialized: '{}'})).rejects.toThrow(/^AUTH_REQUIRED$/);
  expect(forgetSession).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
});

it('reports the end of a session after the save API returns 401', async () => {
  const {auth, send, forgetSession} = await fixture();
  await expect(auth.api.putSave({serialized: '{}'})).rejects.toThrow(/^AUTH_REQUIRED$/);
  expect(auth.state()).toBe('sessionEnded');
  expect(forgetSession).toHaveBeenCalledOnce();
  await expect(auth.api.putSave({serialized: '{}'})).rejects.toThrow(/^AUTH_REQUIRED$/);
  expect(send).toHaveBeenCalledOnce();
});

it('does not mark initial login, manual sign out or pagehide as unexpected expiry', async () => {
  expect((await fixture('/')).auth.state()).toBe('loggedOut');
  const manual = await fixture();
  manual.auth.signOut();
  expect(manual.auth.state()).toBe('loggedOut');
  const leave = await fixture();
  leave.browser.dispatchEvent(new globalThis.Event('pagehide'));
  expect(leave.auth.state()).toBe('loggedOut');
});
