// Candidate-only source-edge fixture. This is not the generated build or browser acceptance.
// Run explicitly: node --test prototypes/story-rpg/station3d/startup-frame-candidate.node-spec.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
const here = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const original = here('./game.js');
const composer = here('./compose.py');
const tail = ' render(now);requestAnimationFrame(tick);';
const entry = 'if(ctx)requestAnimationFrame(tick);';
const replacementTail = ' render(now);if(ctx&&W>0&&H>0&&++draws===2)ready();if(!life.signal.aborted)frameId=requestAnimationFrame(safeTick);';
const replacementEntry = 'function safeTick(now){if(life.signal.aborted)return;try{tick(now);}catch{failed(draws>=2);}}\nif(ctx)frameId=requestAnimationFrame(safeTick);';
for (const edge of [tail, entry]) {
 assert.equal(original.split(edge).length,2,'source edge changed; re-review candidate');
 assert.ok(composer.includes(edge),'composer input changed; re-review candidate');
}
new Function(original.replace(tail,replacementTail).replace(entry,replacementEntry));
const scheduler = new Function('fault','requestAnimationFrame','ready','failed',
 'let draws=0,W=1,H=1,frameId;const ctx={};const life={signal:{aborted:false}};' +
 'function render(now){if(now===fault)throw Error("fixture");}function tick(now){' +
 replacementTail + '}' + replacementEntry);
for (const [fault,expected] of [[1,['startup']],[2,['startup']],[3,['ready','runtime']],[null,['ready']]]) {
 test('candidate scheduler fault ' + (fault ?? 'none'),()=>{
  const queue=[], seen=[];
  scheduler(fault,f=>queue.push(f),()=>seen.push('ready'),x=>seen.push(x?'runtime':'startup'));
  for(let i=1;i<=4&&queue.length;i++)queue.shift()(i);
  assert.deepEqual(seen,expected);
 });
}
