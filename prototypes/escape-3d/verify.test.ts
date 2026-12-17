import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

test('shadow room model and standalone UI pass their Node checks', () => {
  const base = fileURLToPath(new URL('.', import.meta.url));
  const output = execFileSync(process.execPath, ['--test', '--test-reporter=tap', 'model.node-spec.mjs', 'ui.node-spec.mjs'], { cwd: base, encoding: 'utf8' });
  expect(output).toMatch(/# pass 4\b/);
});
