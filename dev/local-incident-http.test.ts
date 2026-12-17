import { Buffer } from 'node:buffer';
import { request } from 'node:http';
import { createServer } from 'vite';
import { expect, it } from 'vitest';
import { devHost, devPort, localApiPlugin } from './local-api-plugin.ts';
import { incidentPath } from './local-api/incident.ts';

it('groups ten intentional dev signals without accepting freeform payloads', async () => {
  const server = await createServer({
    configFile: false,
    plugins: [localApiPlugin()],
    server: {host: devHost, port: 0, strictPort: true, ws: false},
    optimizeDeps: {noDiscovery: true, include: []},
  });
  try {
    await server.listen();
    const address = server.httpServer?.address();
    if (!address || typeof address === 'string') throw new Error('missing loopback port');
    const http = (method: string, body?: string, path = incidentPath, headers = {}) =>
      new Promise<{status?: number; cache?: string; data: unknown}>((resolve, reject) => {
        const req = request({
          host: devHost, port: address.port, path, method, agent: false,
          signal: AbortSignal.timeout(2000),
          headers: {Host: devHost + ':' + devPort, 'Content-Type': 'application/json', ...headers},
        }, async res => {
          try {
            const parts = [];
            for await (const part of res) parts.push(Buffer.from(part));
            resolve({status: res.statusCode, cache: res.headers['cache-control'],
              data: JSON.parse(Buffer.concat(parts).toString('utf8'))});
          } catch (error) { reject(error); }
        });
        req.once('error', reject);
        req.end(body);
      });
    expect(await http('GET')).toEqual({status: 200, cache: 'no-store', data: {groups: 0, occurrences: 0}});
    const safe = '{"code":"SAVE_CHECK_FAILED","severity":"warning"}';
    for (let i = 1; i <= 10; i++) {
      expect(await http('POST', safe)).toEqual({status: 202, cache: 'no-store', data: {groups: 1, occurrences: i}});
    }
    for (const body of [
      '{"code":"RAW_TEXT","severity":"warning"}',
      '{"code":"NETWORK_TIMEOUT","severity":"warning"}',
      '{"code":"SAVE_CHECK_FAILED","severity":"error"}',
      '{"code":"SAVE_CHECK_FAILED","severity":"warning","message":"test@example.invalid"}',
      '{"code":"SAVE_CHECK_FAILED","severity":"warning","url":"https://example.invalid"}',
      '{"code":"SAVE_CHECK_FAILED","severity":"warning","userId":"user-test"}',
      '{"code":"PRIVATE_DUPLICATE","code":"SAVE_CHECK_FAILED","severity":"warning"}',
    ]) {
      expect(await http('POST', body)).toEqual({status: 400, cache: 'no-store', data: {code: 'INVALID_INCIDENT'}});
    }
    expect((await http('POST', 'x'.repeat(2049))).status).toBe(413);
    expect((await http('POST', safe, incidentPath + '?id=blocked')).status).toBe(400);
    expect((await http('POST', safe, incidentPath, {Origin: 'https://example.invalid'})).status).toBe(403);
    expect((await http('POST', safe, incidentPath, {'X-User-Id': 'user-test'})).status).toBe(400);
    expect((await http('POST', safe, incidentPath, {'Content-Type': 'text/plain'})).status).toBe(415);
    expect((await http('DELETE')).status).toBe(405);
    expect(await http('GET')).toEqual({status: 200, cache: 'no-store', data: {groups: 1, occurrences: 10}});
  } finally { await server.close(); }
}, 15_000);
