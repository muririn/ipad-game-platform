import { Buffer } from 'node:buffer';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { SaveService, InMemorySaveStore } from '../ipad-f05/save-service.ts';
import { InMemoryScoreService } from '../ipad-f06/score-service.ts';
import { makeLocalApi } from './local-api/router.ts';
import { BREAKOUT_GAME_ID, breakoutScoreRules } from '../src/breakout-rules.ts';

import { incidentBodyLimit, incidentPath, makeLocalIncidentIntake } from './local-api/incident.ts';

export const devHost = '127.0.0.1';
export const devPort = 5173;
const host = `${devHost}:${devPort}`;
const origin = `http://${host}`;
const gameBodyLimit = 256 * 1024;

function error(res: ServerResponse, status: number, code: string): void {
  res.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Connection': 'close'});
  res.end(JSON.stringify({code}));
}

export function localApiPlugin(): Plugin {
  const handle = makeLocalApi({
    origin, ownerId: 'local-dev',
    incidents: makeLocalIncidentIntake(),
    saves: new SaveService(new InMemorySaveStore()),
    scores: new InMemoryScoreService({ [BREAKOUT_GAME_ID]: breakoutScoreRules }),
  });
  async function serve(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    try {
      if (req.socket.remoteAddress !== devHost || req.headers.host !== host) {
        error(res, 403, 'ORIGIN_DENIED');
        return;
      }
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
      }
      const limit = path.split('?', 1)[0] === incidentPath ? incidentBodyLimit : gameBodyLimit;
      const declared = headers.get('Content-Length');
      if (declared !== null && Number(declared) > limit) {
        error(res, 413, 'BODY_TOO_LARGE');
        return;
      }
      const method = req.method ?? 'GET';
      const chunks: Uint8Array[] = [];
      let size = 0;
      if (method !== 'GET' && method !== 'HEAD') {
        for await (const chunk of req.iterator({destroyOnReturn: false})) {
          // IncomingMessage emits buffers unless configured otherwise.
          const buf = Buffer.from(chunk as Uint8Array);
          size += buf.byteLength;
          if (size > limit) {
            error(res, 413, 'BODY_TOO_LARGE');
            return;
          }
          chunks.push(buf);
        }
      } else if (Number(declared) > 0 || headers.has('Transfer-Encoding')) {
        error(res, 400, 'UNEXPECTED_BODY');
        return;
      }
      const response = await handle(new Request(origin + path, {
        method, headers, ...(size ? {body: Uint8Array.from(Buffer.concat(chunks))} : {}),
      }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
    } catch {
      if (!res.headersSent) error(res, 500, 'INTERNAL_ERROR');
      else res.end();
    }
  }
  return {
    name: 'local-only-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url ?? '/';
        if (!path.startsWith('/api/')) return next();
        void serve(req, res, path);
      });
    },
  };
}
