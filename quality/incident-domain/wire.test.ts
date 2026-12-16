import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';

it('type-checks and exercises the synthetic AWS incident wire contract', () => {
  const path = (name: string) => fileURLToPath(new URL(name, import.meta.url));
  const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
  execFileSync(process.execPath, [tsc, '--ignoreConfig', '--strict', '--target', 'ES2022',
    '--module', 'NodeNext', '--moduleResolution', 'NodeNext', '--allowImportingTsExtensions',
    '--noEmit', '--noUncheckedIndexedAccess', '--skipLibCheck', '--types', 'node', path('./wire.ts')], { stdio: 'pipe' });
  execFileSync(process.execPath, ['--test', path('./wire.node-spec.mjs')], { stdio: 'pipe' });
}, 15_000);
