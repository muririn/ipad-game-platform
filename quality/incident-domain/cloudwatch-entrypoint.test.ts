import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';

it('verifies closed CloudWatch windows and Lambda event guards offline', () => {
  const spec = fileURLToPath(new URL('./cloudwatch-entrypoint.node-spec.mjs', import.meta.url));
  execFileSync(process.execPath, ['--test', spec], {stdio: 'pipe'});
});
