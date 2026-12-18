import {readBoundedJson} from './bounded-json';
// OAuth authorization-code client for trusted, fixed Cognito configuration.
// Requires a *separate verified* OIDC implementation. No unverified JWT decode.
type Options = Readonly<{
  domain: string;
  clientId: string;
  redirectUri: string;
  logoutUri: string;
  scopes: readonly string[];
}>;
type Flow = {state: string; verifier: string; nonce: string; started: number};
type Evidence = {accessToken: string; idToken: string; nonce: string; signal: AbortSignal};
type Session = {token: string; expires: number};
type Dependencies = {
  tab: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  replaceUrl: (safeUrl: string) => void;
  // Must verify signatures, issuer, audiences, token uses, nonce, scope,
  // time validity and access/id subject match. The pool enforces invitations.
  verify: (evidence: Evidence) => Promise<{verifiedNonce: string; expiresAtMs: number}>;
  send: typeof fetch;
  now?: () => number;
};
type Problem = 'CONFIG' | 'FLOW' | 'EXPIRED' | 'CANCELLED' | 'TIMEOUT' | 'REJECTED' | 'UNAVAILABLE';
export class SignInError extends Error {
  constructor(readonly code: Problem) { super(code); }
}
const fail = (reason: Problem): never => { throw new SignInError(reason); };
const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '');
const fresh = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
const validSecret = (s: unknown) => typeof s === 'string' && /^[\w-]{43}$/.test(s);
const validToken = (s: unknown): s is string =>
  typeof s === 'string' && s.length <= 16384 && /^[A-Za-z0-9_~.+/=-]+$/.test(s);

function parseTarget(raw: string): URL {
  let target;
  try { target = new URL(raw); } catch { return fail('CONFIG'); }
  if (target.protocol !== 'https:' || target.username || target.password ||
      target.href !== target.origin + target.pathname) fail('CONFIG');
  return target;
}

export function createPkceClient(config: Options, deps: Dependencies) {
  const {clientId} = config;
  const {origin: base} = parseTarget(config.domain);
  const callback = parseTarget(config.redirectUri);
  const logout = parseTarget(config.logoutUri);
  if ((config.domain !== base && config.domain !== base + '/') ||
      callback.origin !== logout.origin || !/^[a-zA-Z0-9_-]{1,128}$/.test(clientId) ||
      !config.scopes.includes('openid') || config.scopes.some(s => !s || /\s/.test(s))) fail('CONFIG');
  const scope = config.scopes.join(' ');
  const key = 'pkce:v1:' + base + ':' + clientId + ':' + callback.href;
  const clock = deps.now ?? Date.now;
  let generation = 0;
  let session: Session | undefined;
  let pending: AbortController | undefined;
  function clear() {
    forgetSession();
    try { deps.tab.removeItem(key); } catch { fail('UNAVAILABLE'); }
  }
  function forgetSession() {
    generation++;
    session = undefined;
    pending?.abort();
    pending = undefined;
  }

  async function begin(): Promise<string> {
    clear();
    const current = generation;
    try {
      const flow: Flow = {state:fresh(), verifier:fresh(), nonce:fresh(), started:clock()};
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(flow.verifier));
      if (current !== generation) return fail('CANCELLED');
      deps.tab.setItem(key, JSON.stringify(flow));
      const url = new URL('/oauth2/authorize', base);
      url.search = new URLSearchParams({
        response_type:'code', client_id:clientId, redirect_uri:callback.href, scope,
        state:flow.state, nonce:flow.nonce, code_challenge_method:'S256',
        code_challenge:b64url(new Uint8Array(digest))
      }).toString();
      return url.href;
    } catch { return fail(current === generation ? 'UNAVAILABLE' : 'CANCELLED'); }
  }

  async function complete(raw: string): Promise<void> {
    const current = ++generation;
    session = undefined;
    pending?.abort();
    let saved: string | null;
    try {
      // Invoke before any asynchronous work, telemetry or rendering.
      deps.replaceUrl(callback.href);
      saved = deps.tab.getItem(key);
      deps.tab.removeItem(key);
    } catch { return fail('UNAVAILABLE'); }
    if (saved === null) return fail('FLOW');
    let flow: Flow;
    let code: string;
    try {
      const url = new URL(raw);
      flow = JSON.parse(saved);
      const q = url.searchParams;
      const value = q.get('code');
      const age = clock() - flow.started;
      if (!validSecret(flow.state) || !validSecret(flow.verifier) || !validSecret(flow.nonce) ||
          !Number.isSafeInteger(flow.started) || age < 0 ||
          url.origin !== callback.origin || url.pathname !== callback.pathname ||
          url.username || url.password || url.hash ||
          q.getAll('state').length !== 1 || q.get('state') !== flow.state) return fail('FLOW');
      if (age >= 300_000) return fail('EXPIRED');
      if (q.getAll('error').length === 1 && q.get('error') === 'access_denied' && !q.has('code')) return fail('CANCELLED');
      if (q.has('error') || q.getAll('code').length !== 1 || !value || value.length > 2048 || /\s/.test(value)) return fail('FLOW');
      code = value;
    } catch (error) {
      if (error instanceof SignInError) throw error;
      return fail('FLOW');
    }

    const op = new AbortController();
    pending = op;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; op.abort(); }, 8000);
    const cancellation = new Promise<never>((_, reject) => {
      op.signal.addEventListener('abort', () => reject(new Error()), {once:true});
    });
    async function exchange(): Promise<Session> {
      const start = clock();
      const reply = await deps.send(base + '/oauth2/token', {
        method:'POST', cache:'no-store', credentials:'omit', redirect:'error',
        referrerPolicy:'no-referrer', signal:op.signal,
        headers:{'Content-Type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({grant_type:'authorization_code', client_id:clientId,
          redirect_uri:callback.href, code, code_verifier:flow.verifier})
      });
      if (reply.status !== 200 || !/^application\/json\b/i.test(reply.headers.get('content-type') ?? '')) return fail('REJECTED');
      const body = await readBoundedJson(reply, 65_536, op.signal);
      if (op.signal.aborted || !body || typeof body !== 'object') return fail('REJECTED');
      const {access_token: accessToken, id_token: idToken, expires_in: ttl, token_type: kind} =
        body as Record<string, unknown>;
      if (!validToken(accessToken) || !validToken(idToken) || typeof ttl !== 'number' ||
          !Number.isInteger(ttl) || ttl <= 0 || ttl > 86400 || typeof kind !== 'string' ||
          kind.toLowerCase() !== 'bearer') return fail('REJECTED');
      const proof = await deps.verify({accessToken, idToken, nonce:flow.nonce, signal:op.signal});
      if (proof.verifiedNonce !== flow.nonce || !Number.isSafeInteger(proof.expiresAtMs)) return fail('REJECTED');
      const expires = Math.min(proof.expiresAtMs, start + ttl * 1000) - 10_000;
      if (expires <= clock()) return fail('REJECTED');
      return {token:accessToken, expires};
    }
    try {
      const result = await Promise.race([exchange(), cancellation]);
      if (generation !== current || op.signal.aborted) return fail('CANCELLED');
      session = result;
    } catch {
      return fail(timedOut ? 'TIMEOUT' : generation !== current ? 'CANCELLED' : 'REJECTED');
    } finally {
      clearTimeout(timer);
      if (op === pending) pending = undefined;
    }
  }
  function signOut() {
    clear();
    const url = new URL('/logout', base);
    url.search = new URLSearchParams({client_id:clientId, logout_uri:logout.href}).toString();
    return url.href;
  }
  function accessToken() {
    if (!session || session.expires <= clock()) {
      session = undefined;
      return null;
    }
    return session.token;
  }
  return {begin, complete, accessToken, signOut, forgetSession};
}
