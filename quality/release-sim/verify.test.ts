import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';

it('rehearses the release gates and rollback offline', () => {
  const path = fileURLToPath(new URL('./gate.node-spec.mjs', import.meta.url));
  execFileSync(process.execPath, ['--test', path], { stdio: 'pipe' });
});
