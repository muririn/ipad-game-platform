import { describe, expect, it } from 'vitest';
import { emitRuntimeIncident } from './incident-signal.ts';

describe('production runtime incident signal', () => {
  it.each([
    [500, '{"code":"INTERNAL_ERROR","message":"secret"}', 'UNHANDLED_FAILURE', 'error'],
    [504, '{"code":"TIMEOUT"}', 'NETWORK_TIMEOUT', 'warning'],
    [503, '{"code":"RANKING_UNAVAILABLE"}', 'RANK_CHECK_FAILED', 'warning'],
    [503, '{"code":"RETRY_LATER"}', 'SAVE_CHECK_FAILED', 'warning'],
  ])('outputs one top-level fixed signal for status %d', (statusCode, body, code, severity) => {
    const lines: string[] = [];
    emitRuntimeIncident({statusCode,body}, '/api/games/private-player/save', line => lines.push(line));
    expect(lines).toEqual([JSON.stringify({schema:'ipad-game.incident.v1', code, severity}) + '\n']);
  });
  it('ignores auth/client failures and generic busy situations on other routes', () => {
    const lines: string[] = [];
    for (const statusCode of [200,400,401,403,409,422,429,503]) {
      emitRuntimeIncident({statusCode,body:'{"code":"RETRY_LATER"}'}, '/api/runs/private-run/finish', line => lines.push(line));
    }
    expect(lines).toEqual([]);
  });
  it('does not surface writer failures', () => {
    expect(() => emitRuntimeIncident({statusCode:500,body:'{}'}, '', () => {throw new Error('secret');})).not.toThrow();
  });
});
