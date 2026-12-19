import { Buffer } from 'node:buffer';

type RecordFields = Readonly<Record<string, unknown>>;
type Authorizer = { claims?: RecordFields; scopes?: readonly string[] };
/** Only pass the original AWS HTTP API v2 event from an IAM-restricted Lambda entrypoint. */
export interface HttpEvent {
  readonly version: string;
  readonly rawPath: string;
  readonly rawQueryString?: string;
  readonly headers?: Readonly<Record<string, string | undefined>>;
  readonly body?: string;
  readonly isBase64Encoded?: boolean;
  readonly requestContext: {
    readonly http: { readonly method: string };
    readonly authorizer?: { readonly jwt?: Authorizer };
  };
}
type Save = Readonly<{ revision: number; payload: unknown }>;
type Run = Readonly<{runId: string; gameId: string; rulesVersion: string; seed: number; expiresAt: number}>;
type Rank = Readonly<{rank: number; displayName: string; score: number}>;
export interface Ports {
  get(owner: string, game: string, signal: AbortSignal): Promise<Save | null>;
  put(owner: string, game: string, command: RecordFields, signal: AbortSignal): Promise<Save>;
  start(owner: string, game: string, signal: AbortSignal): Promise<Run>;
  finish(owner: string, runId: string, replay: unknown, name: string, signal: AbortSignal): Promise<{score: number}>;
  ranking(game: string, signal: AbortSignal): Promise<readonly Rank[]>;
}
export type RuntimeOptions = Readonly<{
  origin: string; issuer: string; clientId: string; readScope: string; writeScope: string;
  games: readonly string[]; deadlineMs?: number;
  homeTourOwnerSub?: string; homeTourUrl?: string;
}>;

const safeCodes = {
  BAD_REQUEST: 400, INVALID_JSON: 400, UNEXPECTED_BODY: 400, UNAUTHORIZED: 401,
  ORIGIN_DENIED: 403, INSUFFICIENT_SCOPE: 403, NOT_FOUND: 404, UNKNOWN_GAME: 404,
  RUN_NOT_FOUND: 404, CONFLICT: 409, IDEMPOTENCY_MISMATCH: 409, RUN_EXPIRED: 410,
  BODY_TOO_LARGE: 413, EXPECTED_JSON: 415, INVALID_REPLAY: 422, INVALID_SCORE: 422,
  THROTTLED: 429, RETRY_LATER: 503, RANKING_UNAVAILABLE: 503, TIMEOUT: 504,
} as const;
type Code = keyof typeof safeCodes;
function fail(code: Code): never { throw Object.assign(new Error(code), {code}); }
function response(value: unknown, statusCode = 200, allow?: string) {
  return {
    statusCode, headers: {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', ...(allow ? {Allow: allow} : {}),
    }, body: JSON.stringify(value),
  };
}
const slug = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const gameRoute = /^\/api\/games\/([A-Za-z0-9][A-Za-z0-9_-]{0,63})\/(save|runs|ranking)$/;
const finishRoute = /^\/api\/runs\/([A-Za-z0-9][A-Za-z0-9_-]{0,63})\/finish$/;
function subject(jwt: Authorizer | undefined, cfg: RuntimeOptions, scope: string): string {
  const c = jwt?.claims;
  if (!c || c.iss !== cfg.issuer || c.client_id !== cfg.clientId || c.token_use !== 'access' ||
      typeof c.sub !== 'string' || !slug.test(c.sub) ||
      !(typeof c.exp === 'number' || (typeof c.exp === 'string' && /^\d{1,12}$/.test(c.exp))) ||
      !Number.isSafeInteger(Number(c.exp)) || Number(c.exp) <= Math.floor(Date.now() / 1000)) fail('UNAUTHORIZED');
  if (!Array.isArray(jwt?.scopes) || !jwt.scopes.includes(scope)) fail('INSUFFICIENT_SCOPE');
  return c.sub;
}
function parse(event: HttpEvent, headers: Headers, limit: number) {
  const length = headers.get('content-length');
  if (length !== null && !/^\d+$/.test(length)) fail('BAD_REQUEST');
  if (length !== null && Number(length) > limit) fail('BODY_TOO_LARGE');
  const raw = event.body ?? '';
  if (typeof raw !== 'string' || headers.has('content-encoding')) fail('BAD_REQUEST');
  if (!limit) {
    if (raw.length) fail('UNEXPECTED_BODY');
    return;
  }
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(headers.get('content-type') ?? '')) fail('EXPECTED_JSON');
  if (raw.length > (event.isBase64Encoded ? 4 * Math.ceil(limit / 3) : limit)) fail('BODY_TOO_LARGE');
  const bytes = Buffer.from(raw, event.isBase64Encoded ? 'base64' : 'utf8');
  if (bytes.length > limit) fail('BODY_TOO_LARGE');
  if (length !== null && bytes.length !== Number(length)) fail('BAD_REQUEST');
  if (event.isBase64Encoded && bytes.toString('base64') !== raw) fail('INVALID_JSON');
  try {
    const body: unknown = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes));
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail('INVALID_JSON');
    return body as RecordFields;
  } catch { fail('INVALID_JSON'); }
}

function exactKeys(body: RecordFields, expected: string[]) {
  if (Object.keys(body).length !== expected.length || expected.some(k => !Object.hasOwn(body,k))) fail('BAD_REQUEST');
}

/** No runtime fallback: only domain ports and claims from Gateway's configured JWT authorizer. */
export function createHandler(options: RuntimeOptions, ports: Ports) {
  const cfg = {...options};
  const games = new Set(cfg.games);
  const deadline = cfg.deadlineMs ?? 5000;
  const origin = new URL(cfg.origin);
  if (origin.protocol !== 'https:' || origin.origin !== cfg.origin ||
      !/^https:\/\/cognito-idp\.ap-northeast-1\.amazonaws\.com\/ap-northeast-1_[A-Za-z0-9]+$/.test(cfg.issuer) ||
      !/^[A-Za-z0-9]+$/.test(cfg.clientId) || !cfg.readScope || !cfg.writeScope ||
      cfg.readScope === cfg.writeScope || games.size === 0 || [...games].some(game => !slug.test(game)) ||
      !Number.isSafeInteger(deadline) || deadline < 1 || deadline > 5000) throw new Error('Invalid runtime configuration');

  const homeTour = typeof cfg.homeTourOwnerSub === 'string' && slug.test(cfg.homeTourOwnerSub) &&
    typeof cfg.homeTourUrl === 'string' && cfg.homeTourUrl.trim() === cfg.homeTourUrl &&
    /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.chatgpt\.site\/?$/.test(cfg.homeTourUrl)
    ? {owner:cfg.homeTourOwnerSub,url:cfg.homeTourUrl} : undefined;

  async function route(e: HttpEvent, signal: AbortSignal) {
    if (e.version !== '2.0' || !e.requestContext?.http?.method) fail('BAD_REQUEST');
    const method = e.requestContext.http.method;
    const owner = subject(e.requestContext.authorizer?.jwt, cfg, method === 'GET' ? cfg.readScope : cfg.writeScope);
    const headers = new Headers();
    for (const [key, value] of Object.entries(e.headers ?? {})) {
      if (value !== undefined) headers.append(key, value);
    }
    const given = headers.get('origin');
    const site = headers.get('sec-fetch-site');
    if ((given !== null && given !== cfg.origin) || (site !== null && site !== 'same-origin' && site !== 'none')) fail('ORIGIN_DENIED');
    if (e.rawQueryString || ['x-owner-id','x-user-id','x-dev-owner'].some(k => headers.has(k))) fail('BAD_REQUEST');
    if (e.rawPath === '/api/private-apps/home-tour') {
      if (method !== 'GET') return response({code:'METHOD_NOT_ALLOWED'},405,'GET');
      parse(e,headers,0);
      if (!homeTour || owner !== homeTour.owner) fail('NOT_FOUND');
      return response({url:homeTour.url});
    }
    const game = gameRoute.exec(e.rawPath);
    const finish = finishRoute.exec(e.rawPath);
    const gameId = game?.[1];
    if (gameId && !games.has(gameId)) fail('UNKNOWN_GAME');
    if (!gameId && !finish) fail('NOT_FOUND');
    const kind = game?.[2] ?? 'finish';
    const methods = kind === 'save' ? ['GET','PUT'] : kind === 'ranking' ? ['GET'] : ['POST'];
    if (!methods.includes(method)) return response({code:'METHOD_NOT_ALLOWED'},405,methods.join(', '));
    const input = parse(e, headers, kind === 'finish' ? 256 * 1024 : method === 'PUT' ? 96 * 1024 : 0);
    signal.throwIfAborted();
    if (kind === 'save' && gameId) {
      if (input) exactKeys(input, ['expectedRevision','requestId','payload']);
      const save = input ? await ports.put(owner, gameId, input, signal) : await ports.get(owner, gameId, signal);
      return response(save === null ? null : {revision:save.revision,payload:save.payload});
    }
    if (kind === 'runs' && gameId) {
      const {runId,rulesVersion,seed,expiresAt,gameId:storedGame} = await ports.start(owner,gameId,signal);
      if (storedGame !== gameId) throw new Error('Bad game mapping');
      return response({runId,gameId,rulesVersion,seed,expiresAt},201);
    }
    if (kind === 'ranking' && gameId) {
      const rows = await ports.ranking(gameId,signal);
      return response(rows.slice(0,20).map(({rank,score,displayName}) => ({rank,score,displayName})));
    }
    if (!finish?.[1] || !input) fail('BAD_REQUEST');
    exactKeys(input,['replay','displayName']);
    if (typeof input.displayName !== 'string') fail('BAD_REQUEST');
    const {score} = await ports.finish(owner,finish[1],input.replay,input.displayName,signal);
    return response({score});
  }
  return async (event: HttpEvent) => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(Object.assign(new Error('TIMEOUT'),{code:'TIMEOUT'}));
          controller.abort();
        }, deadline);
      });
      return await Promise.race([route(event,controller.signal),timeout]);
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : undefined;
      if (typeof code === 'string' && Object.hasOwn(safeCodes,code)) return response({code},safeCodes[code as Code]);
      return response({code:'INTERNAL_ERROR'},500);
    } finally {
      clearTimeout(timer);
    }
  };
}
