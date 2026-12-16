import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';

it('passes the offline Node fixture tests', () => {
  const fixtures = ["budget-stop.node-spec.mjs"].map(name => fileURLToPath(new URL(name, import.meta.url)));
  execFileSync(process.execPath, ['--test', ...fixtures], { stdio: 'pipe' });
});
