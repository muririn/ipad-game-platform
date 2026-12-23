import { spawnSync } from 'node:child_process';
import { fileURLToPath, URL } from 'node:url';
import { expect, test } from 'vitest';

test('Station candidate composition passes the Python contract', () => {
  const cwd = fileURLToPath(new URL('.', import.meta.url));
  const result = spawnSync('python3', ['-B', '-m', 'unittest', 'discover', '-p', 'test_candidate_profile.py'],
    { cwd, encoding: 'utf8', timeout: 10000 });
  expect(result.status, result.error?.message ?? result.stderr).toBe(0);
  expect(result.stderr).toContain('Ran 4 tests');
});
