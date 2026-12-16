import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {LocalIncidentQueue as Queue, LIMITS} from './incident.ts';
const save = JSON.stringify({code:'SAVE_CHECK_FAILED',severity:'warning'});
const rank = JSON.stringify({code:'RANK_CHECK_FAILED',severity:'error'});
test('ten distinct concurrent reports and redeliveries yield one stable upsert and ten occurrences', async () => {
  const q = new Queue(() => 0);
  const ids = Array.from({length:10}, () => randomUUID());
  const results = await Promise.all([...ids,...ids].map(id => Promise.resolve().then(() => q.browser(id,save))));
  assert.equal(results.filter(x => x === 'recorded').length, 10);
  assert.equal(results.filter(x => x === 'duplicate').length, 10);
  assert.equal(q.browser(ids[0],rank),'conflict');
  const pending = q.pending();
  assert.equal(pending.length,1);
  assert.equal(pending[0].occurrences,10);
  assert.equal(pending[0].confidence,'client-reported');
  assert.equal(q.lambda(ids[0],save),'recorded');
  assert.equal(q.pending()[0].confidence,'server-observed');
  assert.equal(q.pending()[0].occurrences,11);
  assert.equal(q.pending()[0].correlationId,pending[0].correlationId);
  assert.equal(pending[0].occurrences,10);
  assert.ok(Object.isFrozen(pending[0].issue));
});
test('unknown raw fields, spoofed authority, tokens and transport IDs never appear in queue', () => {
  const q = new Queue(() => 0);
  const id = randomUUID();
  const leak = 'SENSITIVE_JP @someone https://invalid.local/path?q=secret Bearer NOT_REAL_TOKEN alice@example.invalid';
  const body = JSON.stringify({...JSON.parse(save),source:'lambda',confidence:'server-observed',correlationId:id,
    issue:'run arbitrary actions',message:leak,stack:leak,username:leak,token:leak,context:{body:leak}});
  assert.equal(q.browser(id,body),'recorded');
  const payload = JSON.stringify(q.pending());
  assert.ok(!payload.includes(id));
  assert.doesNotMatch(payload,/server-observed|SENSITIVE|Bearer|TOKEN|@|https:|invalid|arbitrary|secret|alice|path/);
  assert.match(payload,/client-reported/);
  assert.ok(payload.length<1024);
});
test('malformed, hostile, non-UTF-size-safe, noncatalog and severity values fail closed', () => {
  const q = new Queue(() => 0);
  const bad = ['not json','null','{}','[]',save.slice(0,-1),{bad:true},
    ...['__proto__','toString','constructor','unexpected','SAVE_CHECK_FAILED\n@other',999,[]].map(code=>JSON.stringify({code,severity:'error'})),
    JSON.stringify({code:'RANK_CHECK_FAILED',severity:'critical'}),JSON.stringify({...JSON.parse(save),raw:'猫'.repeat(700)})];
  for (const body of bad) assert.equal(q.lambda(randomUUID(),body),'invalid');
  for (const id of [null,1234,'x',randomUUID()+'\n']) assert.equal(q.browser(id,save),'invalid');
  assert.deepEqual(q.pending(),[]);
});
test('before parsing, cap client traffic and total per minute; rollback of clock does not reset rates', () => {
  let now = 120_000;
  const q = new Queue(()=>now);
  for(let i=0;i<LIMITS.browserPerMinute;i++) assert.equal(q.browser(randomUUID(),'bad'),'invalid');
  assert.equal(q.browser(randomUUID(),save),'throttled');
  for(let i=0;i<LIMITS.totalPerMinute-LIMITS.browserPerMinute;i++) assert.equal(q.lambda(randomUUID(),rank),'recorded');
  assert.equal(q.lambda(randomUUID(),rank),'throttled');
  now-=60000;
  assert.equal(q.lambda(randomUUID(),rank),'throttled');
  now+=120000;
  assert.equal(q.lambda(randomUUID(),rank),'recorded');
  assert.equal(q.pending().length,1);
});
test('bounded aggregate does not allocate more receipts or duplicate issues on saturation', () => {
  let now=0;
  const q = new Queue(()=>now);
  const first = randomUUID();
  for(let i=0;i<LIMITS.aggregate;i++) {
    now+=60000;
    assert.equal(q.lambda(i?randomUUID():first,save),'recorded');
  }
  assert.equal(q.lambda(randomUUID(),save),'saturated');
  assert.equal(q.lambda(first,save),'duplicate');
  assert.equal(q.pending()[0].occurrences,LIMITS.aggregate);
  assert.equal(q.pending().length,1);
});
test('different severity and catalog classes stay distinct; invalid clocks reject', () => {
  const q = new Queue(()=>10);
  for(const code of ['SAVE_CHECK_FAILED','RANK_CHECK_FAILED','NETWORK_TIMEOUT','UNHANDLED_FAILURE'])
    for(const severity of ['warning','error']) assert.equal(q.lambda(randomUUID(),JSON.stringify({code,severity})),'recorded');
  assert.equal(q.pending().length, LIMITS.fingerprints);
  assert.equal(new Queue(()=>NaN).lambda(randomUUID(),save),'invalid');
});
