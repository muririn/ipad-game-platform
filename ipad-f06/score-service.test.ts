import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';

it('passes the standalone Node test suite', () => {
  const fixture = fileURLToPath(new URL('./score-service.node-spec.mjs', import.meta.url));
  execFileSync(process.execPath, ['--test', fixture], { stdio: 'pipe' });
});
