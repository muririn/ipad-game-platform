import { execFileSync } from 'node:child_process';
import { fileURLToPath, URL } from 'node:url';
import { it } from 'vitest';

it('runs the idle-mines prototype tests offline', () => {
  const spec = fileURLToPath(new URL('./pacing.node-spec.mjs', import.meta.url));
  execFileSync(process.execPath, ['--test', spec], {stdio: 'pipe'});
});
