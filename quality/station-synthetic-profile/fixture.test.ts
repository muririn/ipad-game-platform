import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';

it('verifies the isolated synthetic Station profile and its CLI output', () => {
  const files = ['profile.node-spec.mjs', 'fixture-cli.node-spec.mjs']
    .map(name => fileURLToPath(new URL(name, import.meta.url)));
  execFileSync(process.execPath, ['--test', ...files], { stdio: 'pipe', timeout: 15_000 });
}, 20_000);
