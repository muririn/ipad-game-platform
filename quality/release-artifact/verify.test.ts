import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';

it('verifies the detached static release manifest boundary', () => {
  const spec = fileURLToPath(new URL('./artifact.node-spec.mjs', import.meta.url));
  const planner = fileURLToPath(new URL('./plan.node-spec.mjs', import.meta.url));
  execFileSync(process.execPath, ['--test', spec, planner], { stdio: 'pipe' });
}, 15_000);
