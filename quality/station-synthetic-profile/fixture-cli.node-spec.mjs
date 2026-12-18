import { URL } from 'node:url';
import process from 'node:process';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const cli = fileURLToPath(new URL('./fixture-cli.mjs',import.meta.url));
const data = Object.entries({input:'station input','portrait-neutral':'neutral portrait','portrait-warm':'warm portrait','portrait-worried':'worried portrait','intermediate-1':'first stage','intermediate-2':'second stage',final:'final output',csp:'CSP fixture'});
function run(t,{profile='station-synthetic-v1',missing,wrong,existing=false}={}) {
  const dir=mkdtempSync(join(tmpdir(),'station-fixture-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  for(const [k,v] of data) if(k!==missing) writeFileSync(join(dir,k+'.fixture'),'synthetic '+v+(k===wrong?'!':'')+'\n');
  const out=join(dir,'result');
  if(existing) writeFileSync(out,'prior result');
  const before=readdirSync(dir);
  const attempt=spawnSync(process.execPath,[cli,'--profile',profile,'--input-dir',dir,'--output',out],{encoding:'utf8'});
  return {attempt,before,after:readdirSync(dir),out};
}
test('full explicit profile publishes only exact synthetic output',t=>{
  const x=run(t);
  assert.equal(x.attempt.status,0,x.attempt.stderr);
  assert.deepEqual(x.after,[...x.before,'result'].sort());
  assert.equal(readFileSync(x.out,'utf8'),'synthetic final output\n');
});
for(const options of [{profile:'legacy'},{missing:'portrait-warm'},{wrong:'intermediate-2'},{wrong:'csp'},{existing:true}]) test(JSON.stringify(options),t=>{
  const x=run(t,options);
  assert.equal(x.attempt.status,1);
  assert.deepEqual(x.after,x.before);
  if(options.existing) assert.equal(readFileSync(x.out,'utf8'),'prior result');
});
