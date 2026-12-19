import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath, URL} from 'node:url';
import {it} from 'vitest';

it('executes all six continuity recovery preflight cases', () => {
  const spec = fileURLToPath(new URL('./continuity-recovery-preflight.node-spec.mjs', import.meta.url));
  const result = execFileSync(process.execPath, ['--test', '--test-reporter=tap', spec], {encoding: 'utf8', stdio: 'pipe'});
  assert.match(result, /^# pass 6$/m);
});
