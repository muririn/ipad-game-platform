import { SaveError, SaveService } from '../../ipad-f05/save-service.ts';
import { InMemoryScoreService, ScoreError } from '../../ipad-f06/score-service.ts';

import { incidentBodyLimit, incidentPath, type makeLocalIncidentIntake } from './incident.ts';

export type LocalOptions = Readonly<{
  origin: string;
  ownerId: string;
  saves: SaveService;
  scores: InMemoryScoreService;
  incidents?: ReturnType<typeof makeLocalIncidentIntake>;
}>;
const LIMIT = 256 * 1024;
const id = '([A-Za-z0-9][A-Za-z0-9_-]{0,63})';
const gameRoute = new RegExp('^/api/games/' + id + '/(save|runs|ranking)$');
const finishRoute = new RegExp('^/api/runs/' + id + '/finish$');

class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) { super(code); this.status = status; this.code = code; }
}

function json(value: unknown, status = 200, allow?: string): Response {
  const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  if (allow) headers.set('Allow', allow);
  return Response.json(value, { status, headers });
}

async function readText(request: Request, limit: number): Promise<string> {
  if (request.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw new HttpError(415, 'EXPECTED_JSON');
  }
  const declared = request.headers.get('Content-Length');
  if ((declared !== null && (!/^\d+$/.test(declared) || Number(declared) > limit))) {
    throw new HttpError(413, 'BODY_TOO_LARGE');
  }
  if (!request.body) throw new HttpError(400, 'INVALID_JSON');
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  const parts: string[] = [];
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.length;
      if (size > limit) {
        void reader.cancel().catch(() => undefined);
        throw new HttpError(413, 'BODY_TOO_LARGE');
      }
      parts.push(decoder.decode(chunk.value, { stream: true }));
    }
    parts.push(decoder.decode());
    return parts.join('');
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'INVALID_JSON');
  } finally {
    reader.releaseLock();
  }
}

async function read(request: Request): Promise<unknown> {
  const text = await readText(request, LIMIT);
  try { return JSON.parse(text); } catch { throw new HttpError(400, 'INVALID_JSON'); }
}

/** Local development only. Never register in Lambda or behind a shared reverse proxy. */
export function makeLocalApi(opts: LocalOptions): (request: Request) => Promise<Response> {
  const dev = new URL(opts.origin);
  if (dev.origin !== opts.origin || !['127.0.0.1', '[::1]', 'localhost'].includes(dev.hostname) ||
      !['http:', 'https:'].includes(dev.protocol) || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(opts.ownerId)) {
    throw new Error('Local API needs an exact loopback origin and a configured dev owner');
  }
  const { ownerId, origin, saves, scores, incidents } = opts;
  return async (request: Request) => {
    try {
      const url = new URL(request.url);
      const requestOrigin = request.headers.get('Origin');
      const site = request.headers.get('Sec-Fetch-Site');
      if (url.origin !== origin || (requestOrigin !== null && requestOrigin !== origin) ||
          (site !== null && site !== 'same-origin' && site !== 'none')) {
        throw new HttpError(403, 'ORIGIN_DENIED');
      }
      if (['Authorization', 'Cookie', 'X-Owner-Id', 'X-Dev-Owner', 'X-User-Id'].some((name) => request.headers.has(name))) {
        throw new HttpError(400, 'AUTH_NOT_SUPPORTED_IN_LOCAL_API');
      }
      if (url.pathname === incidentPath && incidents) {
        if (url.search) throw new HttpError(400, 'INVALID_INCIDENT');
        if (request.method === 'GET') return json(incidents.summary());
        if (request.method !== 'POST') return json({code: 'METHOD_NOT_ALLOWED'}, 405, 'GET, POST');
        const result = incidents.record(await readText(request, incidentBodyLimit));
        return json(result.body, result.status);
      }
      const game = gameRoute.exec(url.pathname);
      if (game) {
        const gameId = game[1]!;
        if (game[2] === 'save') {
          if (request.method === 'GET') return json(await saves.get(ownerId, gameId));
          if (request.method === 'PUT') return json(await saves.put(ownerId, gameId, await read(request)));
          return json({ code: 'METHOD_NOT_ALLOWED' }, 405, 'GET, PUT');
        }
        if (game[2] === 'ranking') {
          return request.method === 'GET' ? json(scores.ranking(gameId)) : json({ code: 'METHOD_NOT_ALLOWED' }, 405, 'GET');
        }
        if (request.method !== 'POST') return json({ code: 'METHOD_NOT_ALLOWED' }, 405, 'POST');
        if (request.body !== null) throw new HttpError(400, 'UNEXPECTED_BODY');
        return json(scores.start(ownerId, gameId), 201);
      }
      const finish = finishRoute.exec(url.pathname);
      if (finish) {
        if (request.method !== 'POST') return json({ code: 'METHOD_NOT_ALLOWED' }, 405, 'POST');
        const body = await read(request);
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 2 ||
            !Object.hasOwn(body, 'replay') || !Object.hasOwn(body, 'displayName')) throw new HttpError(400, 'BAD_REQUEST');
        const { replay, displayName } = body as Record<string, unknown>;
        if (typeof displayName !== 'string') throw new HttpError(400, 'BAD_REQUEST');
        return json(scores.finish(ownerId, finish[1]!, replay, displayName));
      }
      return json({ code: 'NOT_FOUND' }, 404);
    } catch (error) {
      if (error instanceof HttpError) return json({ code: error.code }, error.status);
      if (error instanceof SaveError) return json({ code: error.code }, error.code === 'BAD_REQUEST' ? 400 : 409);
      if (error instanceof ScoreError) {
        const statuses = { BAD_REQUEST: 400, UNKNOWN_GAME: 404, RUN_NOT_FOUND: 404, RUN_EXPIRED: 410,
          INVALID_REPLAY: 422, IDEMPOTENCY_MISMATCH: 409 } as const;
        return json({ code: error.code }, statuses[error.code]);
      }
      return json({ code: 'INTERNAL_ERROR' }, 500);
    }
  };
}
