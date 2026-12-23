import {test} from 'vitest';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import process from 'node:process';
import {buildReport,presentCurrentHealth} from './continuity-report.mjs';

const at=Date.UTC(2026,11,22,4,0), slots=Array.from({length:6},(_,slot)=>({slot,at,state:'idle'}));
const report=(more={})=>({at,event:{type:'fetched',observation:{at,slots}},events:[],previous:null,...more});
test('current observation does not invent prior idle intervals',()=>{
  const x=buildReport(report());
  assert.deepEqual(x.health,{state:'observed',active:0});
  assert.equal(x.windows.minutes30.total.unknown,10800);
  assert.equal(x.windows.hours24.total.unknown,518400);
  assert.equal(x.windows.minutes30.total.idle,0);
  const y=buildReport(report({event:{type:'fetched',observation:{at,slots:slots.slice(0,5)}}}));
  assert.equal(y.health.state,'unknown');
  assert.equal(y.health.active,undefined);
});
test('real offline CLI: restart with stored checkpoint, invalid input, competing create and private output',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'continuity-test-'));
  const input=join(dir,'in.json'), first=join(dir,'first.json'), second=join(dir,'next.json'), bad=join(dir,'bad.json');
  const run=out=>spawnSync(process.execPath,['dev/continuity-report.mjs',input,out],{encoding:'utf8'});
  const put=x=>writeFileSync(input,JSON.stringify(x));
  try {
    put(report({event:{type:'fetch_failed'}}));
    assert.equal(run(first).status,0);
    const firstBytes=readFileSync(first,'utf8');
    const saved=JSON.parse(firstBytes), later=at+60_000;
    assert.deepEqual(saved.currentDisplay,{label:'不明（取得失敗）'});
    put(report({at:later,event:{type:'fetched',observation:{at:later,slots:slots.map(row=>({...row,at:later}))}},previous:saved.checkpoint}));
    const results=await Promise.all([0,1].map(()=>new Promise(resolve=>{
      const child=spawn(process.execPath,['dev/continuity-report.mjs',input,second],{stdio:'ignore'});
      child.on('exit',resolve);
    })));
    assert.deepEqual(results.sort(),[0,1]);
    const recovered=JSON.parse(readFileSync(second,'utf8'));
    assert.deepEqual(recovered.notice,{kind:'recovered',at:later,durationMs:60_000});
    assert.equal(readFileSync(first,'utf8'),firstBytes);
    put(report({at:later+1000,previous:{...recovered.checkpoint,outageSince:later+2000}}));
    assert.equal(run(bad).status,1);
    assert.equal(existsSync(bad),false);
    assert.equal(run(first).status,1);
    assert.equal(readFileSync(first,'utf8'),firstBytes);
    assert.deepEqual(readdirSync(dir).sort(),['first.json','in.json','next.json']);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
test('invalid persisted timestamps and absent prior checkpoint are denied',()=>{
  const x=buildReport(report({event:{type:'fetch_failed'}}));
  assert.throws(()=>buildReport(report({previous:undefined})));
  assert.throws(()=>buildReport(report({at:at+1000,previous:{...x.checkpoint,lastSuccessfulFetchAt:at+2000}})));
});
test('only evidence from validated work intervals, not raw log identifiers, reaches the report',()=>{
  const event=(kind,t,id)=>({repository:'muririn/ipad-game-platform',source:'issue_work_log',slot:0,issue:220,kind,
    at:new Date(t).toISOString().replace('.000Z','Z'),id,stream:'private-stream',actor:'private-actor'});
  const x=buildReport(report({events:[event('start',at-20_000,'private-start'),event('handoff',at-10_000,'private-end')]}));
  assert.equal(x.windows.minutes30.total.active,10);
  assert.equal(x.windows.hours24.total.active,10);
  for(const key of ['private-stream','private-actor','private-start','private-end'])
    assert.ok(!JSON.stringify(x).includes(key));
});

test('real CLI verifies six distinct slots at one snapshot before reporting zero',()=>{
  const dir=mkdtempSync(join(tmpdir(),'continuity-slots-'));
  const input=join(dir,'in.json');
  const run=(name,observations)=>{
    const out=join(dir,name+'.json');
    writeFileSync(input,JSON.stringify(report({event:{type:'fetched',observation:{at,slots:observations}}})));
    const result=spawnSync(process.execPath,['dev/continuity-report.mjs',input,out],{encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
    return JSON.parse(readFileSync(out,'utf8'));
  };
  try {
    const all=run('all',slots);
    assert.deepEqual(all.health,{state:'observed',active:0});
    assert.deepEqual(all.currentDisplay,{label:'稼働 0 / 6',active:0});
    assert.deepEqual(run('reverse',[...slots].reverse()),all);
    assert.equal(all.windows.minutes30.total.idle,0);
    for(const [name,rows] of [
      ['duplicate',Array(6).fill(slots[0])],['missing',slots.slice(0,5)],
      ['wrong-time',[...slots.slice(0,5),{...slots[5],at:at+1}]],
      ['unknown',[...slots.slice(0,5),{...slots[5],state:'unknown'}]],
      ['legacy',Array(6).fill('idle')],
    ]){
      const actual=run(name,rows);
      assert.deepEqual(actual.health,{state:'unknown',reason:'missing_or_invalid_observation'});
      assert.equal(actual.checkpoint.lastObservation,null);
      assert.equal(actual.windows.minutes30.total.unknown,10800);
    }
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test('current display distinguishes observed zero, stale observations, retrieval failure and missing samples',()=>{
  const fresh=buildReport(report());
  const atLimit=buildReport(report({at:at+40*60_000,event:{type:'tick'},previous:fresh.checkpoint}));
  const delayed=buildReport(report({at:at+40*60_000+1000,event:{type:'tick'},previous:fresh.checkpoint}));
  const failed=buildReport(report({event:{type:'fetch_failed'}}));
  const missing=buildReport(report({event:{type:'fetched',observation:{at,slots:slots.slice(0,5)}}}));
  assert.deepEqual(presentCurrentHealth(fresh),{label:'稼働 0 / 6',active:0});
  assert.deepEqual(presentCurrentHealth(atLimit),{label:'稼働 0 / 6',active:0});
  assert.deepEqual(delayed.currentDisplay,{label:'不明（更新遅延）'});
  assert.deepEqual(presentCurrentHealth(delayed),delayed.currentDisplay);
  assert.deepEqual(presentCurrentHealth(failed),{label:'不明（取得失敗）'});
  assert.deepEqual(missing.currentDisplay,{label:'不明（欠測）'});
  assert.deepEqual(presentCurrentHealth(undefined),{label:'不明（欠測）'});
});
