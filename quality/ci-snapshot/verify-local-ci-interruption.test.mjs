import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {execPath} from 'node:process';
import {setTimeout, clearTimeout} from 'node:timers';
import {test} from 'vitest';
import {verifyLocalCiReceipt} from './verify-local-ci-receipt.mjs';

const checks = ['vitest-offline', 'incident-http'];
const expected = {base:'a'.repeat(40), head:'b'.repeat(40), tree:'c'.repeat(40), workflowBlob:'d'.repeat(40), checks};

async function run(interrupt) {
  const rows = [];
  let observed;
  for (const [i, id] of checks.entries()) {
    const hold = interrupt && i === 1;
    const child = spawn(execPath, ['-e', hold
      ? "console.log('started');setInterval(()=>{},1000)"
      : 'process.exit(0)'], {env:{}, stdio:['ignore', 'pipe', 'inherit']});
    const closed = once(child, 'close');
    const watchdog = setTimeout(() => child.kill('SIGKILL'), 3000);
    if (hold) child.stdout.once('data', () => child.kill('SIGTERM'));
    try {
      const [code, signal] = await closed;
      if (hold) observed = {code, signal};
      rows.push({id, exitCode:code});
    } finally {
      clearTimeout(watchdog);
    }
  }
  return {observed, rows};
}

test('rejects a signal interruption after a successful first check', async () => {
  const failed = await run(true);
  assert.deepEqual(failed.observed, {code:null, signal:'SIGTERM'});
  assert.equal(failed.rows[0].exitCode, 0);
  assert.equal(verifyLocalCiReceipt({...expected,schema:1,complete:true,checks:failed.rows},expected),false);
});

test('accepts two actual successful child exits', async () => {
  const normal = await run(false);
  assert.deepEqual(normal.rows.map(r => r.exitCode), [0,0]);
  assert.equal(verifyLocalCiReceipt({...expected,schema:1,complete:true,checks:normal.rows},expected),true);
});
