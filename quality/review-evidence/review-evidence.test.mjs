import {strict as assert} from 'node:assert';
import {test} from 'vitest';
import {formatReview, normalizeReview, summarizeReview} from './review-evidence.mjs';

const base = {
 game:'windward-lantern', build:'a'.repeat(64), scenario:'first-draw', kind:'apple_device', result:'fail',
 observedAt:'2026-12-18T17:01:01.000Z', source:'https://github.com/muririn/ipad-game-platform/issues/192#issuecomment-7847405727',
 view:{width:820, height:1180, client:'ipad_home_screen'},
};
const device = {game:base.game,build:base.build,scenario:base.scenario,kind:base.kind,client:'ipad_home_screen',asOf:'2026-12-18T17:05:00.000Z'};
const result = (record, target=device) => summarizeReview(record,target);

test('device failure remains a failure; Chromium fault recovery proves only Chromium behavior',()=>{
 const later={...base,kind:'synthetic_fault',result:'pass',view:{...base.view,client:'chromium'}};
 assert.equal(result(base),'fail');
 assert.equal(result(later),'unknown');
 assert.equal(result(later,{...device,kind:'synthetic_fault',client:'chromium'}),'pass');
});

test('same title and previous build, scene, platform, or browser label are not acceptance',()=>{
 for (const delta of [{build:'b'.repeat(64)},{game:'other-title'},{scenario:'resume'},{view:{...base.view,client:'ipad_safari'}},{view:{...base.view,client:'chromium'}}]) {
  assert.equal(result({...base,...delta,result:'pass'}),'unknown');
 }
});

test('code, Linux WebKit and actual iPad are distinct even with identical SHA',()=>{
 const source={...base,kind:'source',result:'pass',view:null};
 const webkit={...base,kind:'browser_emulated',result:'pass',view:{...base.view,client:'webkit'}};
 assert.equal(result(source),'unknown');
 assert.equal(result(webkit),'unknown');
 assert.equal(result({...base,result:'pass'}),'pass');
});

test('publish readback requires an explicit exact deployment and never proves physical play',()=>{
 const live={...base,kind:'live_readback',view:null,result:'pass',deployment:'appgdep_abcdef'};
 const liveTarget={...device,kind:'live_readback',client:undefined,deployment:live.deployment};
 assert.equal(result(live),'unknown');
 assert.equal(result(live,liveTarget),'pass');
 assert.equal(result(live,{...liveTarget,deployment:undefined}),'unknown');
 assert.equal(result(live,{...liveTarget,deployment:'appgdep_previous'}),'unknown');
 assert.equal(result({...live,deployment:null},liveTarget),'unknown');
});

test('blank, invalid calendar date and future observation cannot be turned into pass',()=>{
 for(const observedAt of [null,undefined,'2026-02-29T10:00:00.000Z','2026-12-18T17:10:00.000Z']) {
  assert.equal(result({...base,result:'pass',observedAt}),'unknown');
 }
 assert.equal(result({...base,result:'pass'},{...device,asOf:undefined}),'unknown');
 assert.match(formatReview({...base,result:'unknown',source:null,observedAt:null,view:null}),/未計測（時刻未確認）/);
});

test('bare merge link never asserts hardware and portrait never satisfies requested landscape',()=>{
 assert.equal(result({...base,result:'pass',source:'https://github.com/muririn/ipad-game-platform/pull/241'}),'unknown');
 assert.equal(result({...base,result:'pass'},{...device,view:{width:1180,height:820,client:'ipad_home_screen'}}),'unknown');
 assert.equal(result({...base,result:'pass'},{...device,view:base.view}),'pass');
 assert.equal(result({...base,result:'pass',view:null}),'unknown');
});

test('reject credentials, Markdown escapes, encoded hosts, query strings and unrelated destinations',()=>{
 const source=base.source;
 for(const url of [`${source}?x=secret`,'https://github.com.evil.test/muririn/ipad-game-platform/pull/1','https://git%68ub.com/muririn/ipad-game-platform/pull/1','https://user:pass@github.com/muririn/ipad-game-platform/pull/1','https://github.com./muririn/ipad-game-platform/pull/1','https://github.com/muririn/ipad-game-platform/pull/1)%0a','https://github.com/muririn/unrelated/pull/1']) {
  assert.equal(normalizeReview({...base,source:url}),null);
 }
 assert.match(formatReview(base),/Apple実機.*失敗/);
 assert.match(formatReview(base),/\[根拠\]\(https:\/\/github\.com\//);
});
