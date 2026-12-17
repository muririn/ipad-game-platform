import { execFileSync } from 'node:child_process';
import { fileURLToPath, URL } from 'node:url';
import { it } from 'vitest';

it('runs the escape-store prototype tests offline', () => {
  const spec = fileURLToPath(new URL('./escape.node-spec.mjs', import.meta.url));
  execFileSync(process.execPath, ['--test', spec], {stdio: 'pipe'});
});
