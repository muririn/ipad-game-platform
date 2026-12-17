import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { expect, it } from 'vitest';

it('restores an expired save over HTTP without permitting a new ranked score', () => {
  const script = fileURLToPath(new URL('./local-save-expiry-smoke.mjs', import.meta.url));
  const root = fileURLToPath(new URL('../', import.meta.url));
  // Child owns the clock override and socket; use a bounded process timeout.
  const result = spawnSync(process.execPath, [script], {cwd: root, encoding: 'utf8', timeout: 20_000});
  expect(result.error, result.stderr).toBeUndefined();
  expect(result.status, result.stderr || result.stdout).toBe(0);
  expect(result.stdout).toContain('HTTP expired save / unranked continuation smoke: OK');
}, 25_000);
