import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import process from 'node:process';
import {test} from 'vitest';
import {classifyVerifyFailure} from './ci-failure.mjs';
const expected={repositoryId:1499292716,workflowId:456588732,runId:52,attempt:2,head:'a'.repeat(40),base:'b'.repeat(40)};
const step=name=>({name,status:'completed',conclusion:'failure'});
const job={id:8,name:'Local checks',status:'completed',conclusion:'failure',run_id:52,steps:[step('Build')]};
const fixture=({run={},page={},check={}}={})=>({expected,run:{...expected,status:'completed',conclusion:'failure',...run},
 jobPage:{runId:52,attempt:2,complete:true,jobs:[{...job,...check}],...page}});
const hold={status:'HOLD',reason:'UNVERIFIED_EVIDENCE'};
test('uses only known required step identities and never guesses runner or billing',()=>{
 for(const [name,stage] of [['Run npm ci','DEPENDENCY_INSTALL'],['Verify browser scope and fixture contract offline','STATIC_JS_SYNTAX_OR_CHECK'],
  ['Required real Chrome smoke for changed prototypes','CHROME_RUNTIME'],['Build','BUILD'],['Unit tests','OTHER_TEST']]){
  assert.deepEqual(classifyVerifyFailure(fixture({check:{steps:[step(name)]}})),{status:'FAILED',runId:52,stage});
 }
 assert.deepEqual(classifyVerifyFailure(fixture({check:{steps:[]}})),{status:'FAILED',runId:52,stage:'NOT_STARTED_OR_UNOBSERVED'});
});
test('incomplete, stale, ambiguous and contradictory evidence is held',()=>{
 for(const value of [fixture({run:{attempt:1}}),fixture({run:{head:'c'.repeat(40)}}),fixture({run:{base:'c'.repeat(40)}}),
  fixture({page:{complete:false}}),fixture({page:{attempt:1}}),fixture({page:{jobs:[job,{...job,id:9}]}}),fixture({page:{jobs:[]}}),
  fixture({check:{steps:[step('PRIVATE_MARKER')]}}),fixture({check:{steps:[step('Build'),step('Unit tests')]}}),fixture({check:{steps:null}})]){
  assert.deepEqual(classifyVerifyFailure(value),hold);
 }
});
test('pending, cancelled and passed stay distinct',()=>{
 for(const [status,conclusion,wanted] of [['in_progress',null,'PENDING'],['completed','cancelled','CANCELLED'],['completed','success','PASSED']]){
  assert.deepEqual(classifyVerifyFailure(fixture({run:{status,conclusion},check:{status,conclusion}})),{status:wanted,runId:52});
 }
});
test('real CLI uses only safe output and does not echo raw JSON/errors',()=>{
 const execute=input=>spawnSync(process.execPath,['dev/ci-failure.mjs'],{input,encoding:'utf8'});
 const known=execute(JSON.stringify(fixture({check:{logs_url:'DO_NOT_ECHO',steps:[{...step('Build'),raw:'DO_NOT_ECHO'}]}})));
 assert.equal(known.status,0);
 assert.deepEqual(JSON.parse(known.stdout),{status:'FAILED',runId:52,stage:'BUILD'});
 const other=execute(JSON.stringify(fixture({check:{steps:[step('DO_NOT_ECHO')]}})));
 assert.equal(other.status,0);
 assert.deepEqual(JSON.parse(other.stdout),hold);
 for(const bad of ['{DO_NOT_ECHO',JSON.stringify({raw:'DO_NOT_ECHO'.repeat(14000)})]){
  const cli=execute(bad);
  assert.equal(cli.status,2);
  assert.equal(cli.stdout,'');
  assert.equal(cli.stderr,'Invalid CI diagnosis input.\n');
 }
});
