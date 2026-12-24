import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const entry = fileURLToPath(new URL('./operational-issue-close.mjs', import.meta.url));
function run(action, body) {
  const dir = mkdtempSync(join(tmpdir(), 'operational-close-'));
  try {
    const path = join(dir, 'event.json');
    writeFileSync(path, JSON.stringify({ action, repository: { full_name: 'muririn/ipad-game-platform' },
      pull_request: { base: { ref: 'main' }, body } }));
    return spawnSync(process.execPath, [entry], { encoding: 'utf8',
      env: { ...process.env, GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: path } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

it.each(['opened', 'edited'])('enforces the same PR-body policy on %s', (action) => {
  for (const issue of [567, 605]) {
    for (const body of [
      `Closes #${issue}`, `FIXES: https://github.com/muririn/ipad-game-platform/issues/${issue}`,
      `Resolves muririn/ipad-game-platform#${issue}`, `Fixes #612, resolves #${issue}`,
    ]) {
      const result = run(action, body);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Use Refs');
    }
  }
  for (const body of [null, '', 'Refs #567 and #605', 'Closes #612', 'Closes #5670',
    'Fixes another/repo#605', 'Fixed https://github.com/another/repo/issues/567',
    'Preview only: #567 and #605', 'Body data: $(printf UNEXPECTED)']) {
    const result = run(action, body);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('');
  }
});
