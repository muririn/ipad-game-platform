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
  assert.equal(existsSync(path('src/Breakout.tsx')),false);
  for(const file of ['src/breakout-rules.ts','src/breakout-save-continuity.ts','src/breakout-save-continuity.test.ts',
    'quality/repair-rehearsal/policy.ts','infra/trial/breakout-signed-preview.yaml'])
    assert.equal(existsSync(path(file)),true,file);
});
test('retired 2D stage rush has no launch page and historical rule checks remain',()=>{
  const dir='prototypes/breakout-stages/';
  for(const file of ['breakout-wave-layout.html','ui.html'])
    assert.equal(existsSync(path(dir+file)),false,file);
  for(const file of ['waves.mjs','waves.node-spec.mjs','verify.test.ts'])
    assert.equal(existsSync(path(dir+file)),true,file);
});
test('retired 2D cat bakery has no launch or packaging entry and rule checks remain',()=>{
  const dir='prototypes/idle-cat-bakery/';
  for(const file of ['index.html','single.html','package.py'])
    assert.equal(existsSync(path(dir+file)),false,file);
  for(const file of ['rules.mjs','rules.node-spec.mjs','verify.test.ts'])
    assert.equal(existsSync(path(dir+file)),true,file);
});
