import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {it} from 'vitest';

it('fences concurrent workers through DynamoDB-style condition checks', () => {
  execFileSync(process.execPath, ['--test',
    fileURLToPath(new URL('./dynamo-outbox.node-spec.mjs', import.meta.url)),
  ], {stdio:'pipe'});
});
