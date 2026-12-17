import {test} from 'node:test';import assert from 'node:assert/strict';import {chart,newRun,tap,advance} from './chart.mjs';
test('fixed score chart has 3 lanes, ordered notes and count-in',()=>{assert.equal(new Set(chart.map(x=>x.lane)).size,3);assert.equal(chart[0].time,2);assert.ok(chart.every((n,i)=>i===0||n.time>chart[i-1].time));});
test('perfect, good, miss, combo and restart',()=>{const r=newRun();assert.equal(tap(r,0,2),'PERFECT');assert.equal(r.score,100);assert.equal(tap(r,1,2.61),'GOOD');assert.equal(r.combo,2);advance(r,3.2);assert.equal(r.combo,0);assert.equal(r.best,2);assert.equal(newRun().hits,0);});
test('wrong lane and double taps cannot mint points',()=>{const r=newRun();assert.equal(tap(r,1,2),'空振り');tap(r,0,2);tap(r,0,2);assert.equal(r.score,100);assert.equal(r.hits,1);});

import {tapFeedback} from './feedback.mjs';
test('feedback has an ascending combo, descending miss, and a single success cue',()=>{
 const combo=tapFeedback('GOOD',5), miss=tapFeedback('MISS',0), good=tapFeedback('GOOD',4);
 assert.equal(combo.kind,'combo');
 assert.equal(combo.line,'5コンボ！');
 assert.ok(combo.notes[0][0]<combo.notes.at(-1)[0]);
 assert.ok(miss.notes[0][0]>miss.notes.at(-1)[0]);
 assert.equal(tapFeedback('空振り',0).kind,'miss');
 assert.equal(good.notes.length,1);
 assert.equal(tapFeedback('PERFECT',10).kind,'combo');
 assert.equal(tapFeedback('PERFECT',11).kind,'perfect');
});
