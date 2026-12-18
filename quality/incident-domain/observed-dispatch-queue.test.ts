import {execFileSync} from 'node:child_process';
import {fileURLToPath, URL} from 'node:url';
import {it} from 'vitest';

it('checks observed-generation acknowledgement using the isolated durable queue', () => {
  const spec = fileURLToPath(new URL('./observed-dispatch-queue.node-spec.mjs', import.meta.url));
  execFileSync(process.execPath, ['--test', spec], {stdio: 'pipe'});
});
