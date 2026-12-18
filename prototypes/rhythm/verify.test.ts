import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';

it('checks chart, package and reduced-motion combo feedback with the Node test runner', () => {
  const chart = fileURLToPath(new URL('./rhythm.node-spec.mjs', import.meta.url));
  const bundle = fileURLToPath(new URL('./rhythm-package.node-spec.mjs', import.meta.url));
  execFileSync(process.execPath, ['--test', chart, bundle], { stdio: ['ignore', 'pipe', 'pipe'] });
});
