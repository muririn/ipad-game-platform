import {test} from 'vitest';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {URL} from 'node:url';

const root=new URL('../../',import.meta.url);
const path=value=>new URL(value,root);
test('retired standalone preview cannot be built or mounted from the current source',()=>{
  assert.equal(existsSync(path('prototypes/breakout-practice/')),false);
  for(const file of ['README.md','infra/trial/README.md']){
    const text=readFileSync(path(file),'utf8');
    assert.ok(!text.includes('prototypes/breakout-practice'));
    assert.ok(!text.includes('プレイ開始'));
  }
});
test('historical replay and repair policy remain available',()=>{
  for(const file of ['src/breakout-rules.ts','src/Breakout.tsx','src/breakout-restore-confirmation.test.ts',
    'quality/repair-rehearsal/policy.ts','infra/trial/breakout-signed-preview.yaml'])
    assert.equal(existsSync(path(file)),true,file);
});
