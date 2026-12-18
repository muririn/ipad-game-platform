import { test } from 'vitest';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const cli = fileURLToPath(new URL('./preview.mjs',import.meta.url));
const run = (input,args=[]) => spawnSync(process.execPath,[cli,...args],{input,encoding:'utf8',timeout:3000});
const observation={consent:'approved-summary',device:'local-chromium-touch',revision:'1'.repeat(40),symptom:'touch-no-response',outcome:'failed'};
const {device,revision,symptom}=observation;
const dispositions=[{device,revision,symptom,disposition:'cancelled'}];

test('repeated input suppresses only the exact prior outcome, not a new revision',()=>{
  const input=JSON.stringify({observations:[observation,{...observation,revision:'2'.repeat(40)}],openIssues:[],dispositions});
  const once=run(input), twice=run(input);
  assert.equal(once.status,0);
  assert.deepEqual([twice.status,twice.stdout,twice.stderr],[0,once.stdout,'']);
  const [candidate,...others]=JSON.parse(once.stdout);
  assert.deepEqual(others,[]);
  assert.equal(candidate.action,'draft-only');
  assert.deepEqual(candidate.evidence,[{device,revision:'2'.repeat(40),outcomes:['failed']}]);
});

test('unknown data, malformed bytes, oversize and unneeded arguments fail without echo',()=>{
  const input=JSON.stringify({observations:[],openIssues:[],dispositions:[]});
  for (const result of [
    run(JSON.stringify({observations:[],openIssues:[],dispositions:[],notes:'private-example'})),
    run(Buffer.from([0xff])),
    run('x'.repeat(64*1024+1)),
    run(input,['unused']),
  ]) {
    assert.deepEqual([result.status,result.stdout,result.stderr],[2,'','Invalid approved playtest JSON.\n']);
  }
});
