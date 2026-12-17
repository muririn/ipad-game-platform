import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';

it('verifies CloudWatch aggregation and private issue reconciliation offline', () => {
  const spec = fileURLToPath(new URL('./cloudwatch-ticket.node-spec.mjs', import.meta.url));
  execFileSync(process.execPath, ['--test', spec], {stdio: 'pipe'});
});
