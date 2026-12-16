import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';

it('verifies the offline project budget contract', () => {
  const spec = fileURLToPath(new URL('./contract.node-spec.mjs', import.meta.url));
  execFileSync(process.execPath, ['--test', spec], { stdio: 'pipe' });
}, 15_000);
