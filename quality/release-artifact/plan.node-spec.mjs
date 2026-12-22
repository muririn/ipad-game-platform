import assert from 'node:assert/strict';
import {test} from 'node:test';
import {planRelease,planRollback,verifyRollbackReadback} from './plan.mjs';

const stable = ['icon-180.png','icon-192.png','icon-512.png','manifest.webmanifest','sw.js','index.html'];
const types = {js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',html:'text/html; charset=utf-8',
  png:'image/png',webmanifest:'application/manifest+json'};
const manifest = c => ({schema:'ipad-static-pwa-v1',assurance:'static-artifact-only',revision:c.repeat(40),
  files:[...stable,`assets/index-${c.repeat(8)}.css`,`assets/index-${c.repeat(8)}.js`].map(path =>
    ({path,bytes:19,sha256:c.repeat(64)}))});
const evidence = Object.fromEntries(['createIfAbsent','compareAndSwapVersion','fencedMutation',
  'quiescentRead','intermediateCompatibility','knownGoodReplayBytes','verifiedCandidateBytes'].map(k => [k,'test']));
function row({path:key,bytes,sha256},version) {
  return {key,sha256,bytes,version,contentType:types[key.split('.').at(-1)],
    cacheControl:key.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache, max-age=0, must-revalidate'};
}
function fixture() {
  const previous = manifest('a'), next = manifest('b');
  return {previous,next,observed:previous.files.map(e => row(e,'v1')),evidence,fence:'first',certify:()=>true};
}

test('publishes immutable files first, stable entry last, with exact metadata and preconditions', () => {
  const p = planRelease(fixture());
  assert.deepEqual(p.steps.map(v => v.key), ['assets/index-bbbbbbbb.css','assets/index-bbbbbbbb.js',...stable]);
  assert.deepEqual(p.steps[0].expect,{absent:true});
  assert.equal(p.steps[0].cacheControl,'public, max-age=31536000, immutable');
  assert.equal(p.steps.at(-1).cacheControl,'no-cache, max-age=0, must-revalidate');
  assert.equal(p.steps.at(-1).expect.version,'v1');
  assert(p.steps.every(v => v.op === 'put' && v.fence === 'first'));
});

test('uncertified provider, missing prior release, empty state and wrong metadata fail closed', () => {
  const input = fixture();
  assert.throws(()=>planRelease({...input,certify:()=>false}),/evidence/);
  assert.throws(()=>planRelease({...input,previous:undefined,observed:[]}),/First release/);
  assert.throws(()=>planRelease({...input,observed:[]}),/drift/);
  const drift = input.observed.map(entry => ({...entry}));
  drift[0].cacheControl = 'public';
  assert.throws(()=>planRelease({...input,observed:drift}),/drift/);
});

test('immutable collisions and names outside the manifest allowlist are held', () => {
  const f = fixture();
  const candidate = f.next.files.find(e => e.path.endsWith('.js') && e.path.startsWith('assets/'));
  f.observed.push(row({...candidate,sha256:'c'.repeat(64)},'v2'));
  assert.throws(()=>planRelease(f),/collision/);
  f.next.files[0].path = '../index.html';
  assert.throws(()=>planRelease(f),/Invalid object entry/);
});

test('recover a verified partial publish; retain immutable files, restore only acknowledged mutable objects', () => {
  const f = fixture(), {steps} = planRelease(f), applied = steps.slice(0,4);
  const current = new Map(f.observed.map(record => [record.key,record]));
  for (const step of applied) current.set(step.key,row(f.next.files.find(e => e.path === step.key),'v2'));
  const receipts = applied.map(({key,sha256,fence})=>({key,sha256,fence,version:'v2'}));
  const input = {...f,beforePublish:f.observed,current:[...current.values()],receipts};
  const plan = planRollback(input);
  assert.deepEqual(plan.steps.map(v=>v.key),stable.slice(0,2));
  assert(plan.steps.every(v=>v.expect.version==='v2' && v.sha256==='a'.repeat(64) && v.op==='put'));
  assert.throws(()=>planRollback({...input,receipts:receipts.slice(0,-1)}),/unknown or newer/);
  assert.throws(()=>planRollback({...input,receipts:receipts.slice(1)}),/receipt/);
  current.set(stable[0],{...current.get(stable[0]),version:'v3'});
  assert.throws(()=>planRollback({...input,current:[...current.values()]}),/unknown or newer/);
});

test('independent restore readback requires fresh exact version, previous bytes and retained immutables', () => {
  const f = fixture(), steps = planRelease(f).steps.slice(0,4);
  const partial = new Map(f.observed.map(item=>[item.key,item]));
  for (const step of steps) partial.set(step.key,row(f.next.files.find(e=>e.path===step.key),'v2'));
  const input = {...f,beforePublish:f.observed,current:[...partial.values()],
    receipts:steps.map(({key,fence,sha256})=>({key,fence,sha256,version:'v2'}))};
  const rollback = planRollback(input), restored = new Map(partial);
  const restoreReceipts = rollback.steps.map(({key,fence,sha256})=>({key,fence,sha256,version:'v3'}));
  for (const {key} of restoreReceipts) restored.set(key,row(f.previous.files.find(e=>e.path===key),'v3'));
  const postRestore = [...restored.values()];
  assert.deepEqual(verifyRollbackReadback({...input,postRestore,restoreReceipts}),
    {restoredRevision:f.previous.revision,immutableObjectsRetained:true});
  assert.throws(()=>verifyRollbackReadback({...input,postRestore,restoreReceipts:[]}),/receipt/);
  assert.throws(()=>verifyRollbackReadback({...input,postRestore,restoreReceipts:restoreReceipts.map(r=>({...r,version:'v1'}))}),/receipt/);
  assert.throws(()=>verifyRollbackReadback({...input,postRestore,restoreReceipts:restoreReceipts.map(r=>({...r,version:'v2'}))}),/receipt/);
  assert.throws(()=>verifyRollbackReadback({...input,postRestore,restoreReceipts:[...restoreReceipts].reverse()}),/receipt/);
  assert.throws(()=>verifyRollbackReadback({...input,postRestore,restoreReceipts:[{...restoreReceipts[0],key:steps[0].key},restoreReceipts[1]]}),/receipt/);
  assert.throws(()=>verifyRollbackReadback({...input,postRestore,restoreReceipts:[restoreReceipts[0],restoreReceipts[0]]}),/receipt/);
  assert.throws(()=>verifyRollbackReadback({...input,postRestore,restoreReceipts:[{...restoreReceipts[0],fence:'another'},restoreReceipts[1]]}),/receipt/);
  assert.throws(()=>verifyRollbackReadback({...input,postRestore:postRestore.map(r=>r.key===stable[0]?{...r,version:'v4'}:r),restoreReceipts}),/expected version/);
  assert.throws(()=>verifyRollbackReadback({...input,postRestore:postRestore.map(r=>r.key===stable[0]?{...r,cacheControl:'wrong'}:r),restoreReceipts}),/exact prior bytes/);
  assert.throws(()=>verifyRollbackReadback({...input,postRestore:postRestore.map(r=>r.key===stable[0]?{...r,sha256:'b'.repeat(64)}:r),restoreReceipts}),/exact prior bytes/);
  assert.throws(()=>verifyRollbackReadback({...input,postRestore:postRestore.filter(r=>r.key!==steps[0].key),restoreReceipts}),/Immutable object/);
});

test('rejects the unversioned null ID on observed objects', () => {
  const input = fixture();
  input.observed[0].version = 'null';
  assert.throws(() => planRelease(input), /Invalid or unscoped observation/);
});
