import assert from 'node:assert/strict';
import {test} from 'vitest';
import {nextTravelObjective as next} from './model.mjs';
const talk='yui-mentioned-board', examined='station-board-examined', told='yui-heard-observation';
test('a first visit and unrecognized or out-of-order evidence reveal nothing',()=>{
 for(const value of [undefined,[],{},[examined],[told],[{text:'答え'}],[['yui-mentioned-board']],Array(129).fill(talk)])assert.equal(next(value),'');
});
test('one known objective is restored after reload without duplicate dialogue',()=>{
 const first='待合室の掲示板をまだ調べていない。',second='ユイに、掲示板で見つけたことを伝えよう。';
 const recorded=Object.freeze([talk,talk]);assert.equal(next(recorded),first);
 assert.equal(next(JSON.parse(JSON.stringify(recorded))),first);
 assert.equal(next([talk,told,examined,examined]),second);
 assert.equal(next([talk,examined,told,talk]),'');
});
test('output is fixed text: arbitrary input, unvisited places and answers do not surface',()=>{
 const hidden='未訪問の渡し場にある赤い答え';
 assert.equal(next([hidden,talk,hidden]),'待合室の掲示板をまだ調べていない。');
 assert.ok(!next([talk,examined,hidden]).includes(hidden));
});
