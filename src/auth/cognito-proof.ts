import {readBoundedJson} from './bounded-json.ts';

type Fields = Record<string, unknown>;
type ProofInput = {accessToken:string; idToken:string; nonce:string; signal:AbortSignal};
const ISSUER = /^https:\/\/cognito-idp\.ap-northeast-1\.amazonaws\.com\/ap-northeast-1_[A-Za-z0-9]{1,55}$/;
const DOMAIN = /^https:\/\/[a-z0-9][a-z0-9-]{1,47}[a-z0-9]\.auth\.ap-northeast-1\.amazoncognito\.com$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KID = /^[A-Za-z0-9_+/-]{1,127}={0,2}$/;
const APP_ID = /^[A-Za-z0-9]{1,128}$/;
const SCOPES = Object.freeze(['openid', 'ipad-game-api/read', 'ipad-game-api/write']);
const tokenError = (): never => { throw new Error('INVALID_PROOF'); };

function fields(value: unknown): Fields {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return tokenError();
  return value as Fields;
}
const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
  .replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '');
function bytes(encoded: unknown, max: number): Uint8Array<ArrayBuffer> {
  if (typeof encoded !== 'string' || !/^[A-Za-z0-9_-]+$/.test(encoded) || encoded.length > max) return tokenError();
  const decoded = Uint8Array.from(atob(encoded.replaceAll('-','+').replaceAll('_','/')), c => c.charCodeAt(0));
  if (base64url(decoded) !== encoded) return tokenError();
  return decoded;
}
const decoder = new TextDecoder('utf-8', {fatal:true});
const encoder = new TextEncoder();

function parseJWT(token: string) {
  const parts = token.split('.');
  const [header64, body64, sig64] = parts;
  if (parts.length !== 3 || !header64 || !body64 || !sig64) return tokenError();
  const header = fields(JSON.parse(decoder.decode(bytes(header64, 1024))));
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !KID.test(header.kid) ||
      Object.keys(header).some(k => k !== 'alg' && k !== 'kid' && k !== 'typ') ||
      (header.typ !== undefined && header.typ !== 'JWT')) return tokenError();
  return {
    kid:header.kid,
    claims:fields(JSON.parse(decoder.decode(bytes(body64, 12288)))),
    message:encoder.encode(header64 + '.' + body64),
    signature:bytes(sig64, 690),
  };
}

function time(claims: Fields, now: number) {
  const {exp,iat,nbf} = claims;
  if (typeof exp !== 'number' || !Number.isSafeInteger(exp) || exp <= now ||
      typeof iat !== 'number' || !Number.isSafeInteger(iat) || iat > now + 30 || iat <= now - 900 ||
      exp <= iat || exp - iat > 900 ||
      (nbf !== undefined && (typeof nbf !== 'number' || !Number.isSafeInteger(nbf) || nbf > now))) return tokenError();
  return exp;
}

export function productionAuthConfig(origin: string, domain: unknown, issuer: unknown, clientId: unknown) {
  const expected = new URL(origin);
  if (expected.protocol !== 'https:' || expected.origin !== origin || expected.port ||
      !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(expected.hostname) ||
      typeof domain !== 'string' || !DOMAIN.test(domain) || typeof issuer !== 'string' || !ISSUER.test(issuer) ||
      typeof clientId !== 'string' || !APP_ID.test(clientId)) return tokenError();
  return {domain, issuer, clientId, scopes:SCOPES, redirectUri:origin+'/auth/callback', logoutUri:origin+'/'};
}
type Config = ReturnType<typeof productionAuthConfig>;

export function createCognitoProofVerifier(config: Pick<Config,'issuer'|'clientId'>, send: typeof fetch, clock = Date.now) {
  const {issuer,clientId} = config;
  if (!ISSUER.test(issuer) || !APP_ID.test(clientId)) return tokenError();
  const jwksUrl = issuer + '/.well-known/jwks.json';
  return async ({accessToken,idToken,nonce,signal}:ProofInput) => {
    try {
      signal.throwIfAborted();
      const access = parseJWT(accessToken);
      const id = parseJWT(idToken);
      if (access.kid === id.kid || !/^[A-Za-z0-9_-]{43}$/.test(nonce)) return tokenError();
      const reply = await send(jwksUrl,{
        method:'GET', cache:'no-store', credentials:'omit', redirect:'error', referrerPolicy:'no-referrer', signal,
      });
      if (reply.status !== 200 || reply.redirected || (reply.url && reply.url !== jwksUrl)) return tokenError();
      const {keys} = fields(await readBoundedJson(reply, 32_768, signal));
      if (!Array.isArray(keys) || keys.length < 2 || keys.length > 16) return tokenError();
      const records = keys.map(fields);
      async function verify(parsed: ReturnType<typeof parseJWT>) {
        const matches = records.filter(k => k.kid === parsed.kid);
        const jwk = matches[0];
        if (matches.length !== 1 || !jwk || jwk.kty !== 'RSA' || jwk.alg !== 'RS256' || jwk.use !== 'sig' ||
            typeof jwk.n !== 'string' || jwk.e !== 'AQAB') return tokenError();
        const modulus = bytes(jwk.n, 685);
        if (modulus.byteLength < 256 || modulus.byteLength > 512 || modulus[0]! < 128 ||
            parsed.signature.length !== modulus.byteLength) return tokenError();
        signal.throwIfAborted();
        const key = await crypto.subtle.importKey('jwk', {kty:'RSA',n:jwk.n,e:jwk.e,alg:'RS256',use:'sig'},
          {name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'}, false, ['verify']);
        if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,parsed.signature,parsed.message)) return tokenError();
      }
      await Promise.all([verify(access),verify(id)]);
      signal.throwIfAborted();
      const a = access.claims, i = id.claims;
      if (a.iss !== issuer || i.iss !== issuer || a.client_id !== clientId || Object.hasOwn(a,'aud') ||
          i.aud !== clientId || (i.azp !== undefined && i.azp !== clientId) ||
          a.token_use !== 'access' || i.token_use !== 'id' || i.nonce !== nonce ||
          typeof a.sub !== 'string' || !UUID.test(a.sub) || i.sub !== a.sub ||
          typeof a.scope !== 'string' || SCOPES.some(s => !(a.scope as string).split(' ').includes(s))) return tokenError();
      if (i.at_hash !== undefined) {
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(accessToken)));
        if (i.at_hash !== base64url(digest.subarray(0,16))) return tokenError();
      }
      const now = Math.floor(clock()/1000);
      signal.throwIfAborted();
      return {verifiedNonce:nonce,expiresAtMs:1000*Math.min(time(a,now),time(i,now))};
    } catch { return tokenError(); }
  };
}
