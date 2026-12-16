import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {it} from 'vitest';

it('exercises durable save transactions without an AWS connection', () => {
  const spec = fileURLToPath(new URL('dynamo-save-store.node-spec.mjs', import.meta.url));
  execFileSync(process.execPath, ['--test', spec], {stdio:'pipe'});
});
