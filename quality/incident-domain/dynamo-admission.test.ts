import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';

it('verifies the offline shared incident command graph against SDK input shapes', () => {
  const path = (name: string) => fileURLToPath(new URL(name, import.meta.url));
  const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
  execFileSync(process.execPath, [tsc, '--ignoreConfig', '--strict', '--target', 'ES2022',
    '--module', 'NodeNext', '--moduleResolution', 'NodeNext', '--allowImportingTsExtensions',
    '--noEmit', '--noUncheckedIndexedAccess', '--skipLibCheck', '--types', 'node', path('./dynamo-admission.ts')], {stdio: 'pipe'});
  execFileSync(process.execPath, ['--test', path('./dynamo-admission.node-spec.mjs')], {stdio: 'pipe'});
}, 15_000);
