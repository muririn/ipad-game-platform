import assert from 'node:assert/strict';
import {test} from 'vitest';
import {verifyLocalCiReceipt as validate} from './verify-local-ci-receipt.mjs';
const ids=['lint','vitest-offline','incident-http','save-expiry-http'];
const expected={base:'a'.repeat(40),head:'b'.repeat(40),tree:'c'.repeat(40),workflowBlob:'d'.repeat(40),checks:ids};
const receipt={...expected,schema:1,complete:true,checks:ids.map(id=>({id,exitCode:0}))};
test('accepts complete receipt regardless of check order',()=>assert.equal(validate({...receipt,checks:[...receipt.checks].reverse()},expected),true));
for(const key of ['base','head','tree','workflowBlob']) test('rejects changed '+key,()=>assert.equal(validate({...receipt,[key]:'e'.repeat(40)},expected),false));
for(const [name, mutate] of [
 ['interruption',r=>{r.complete=false}],['missing HTTP',r=>{r.checks.pop()}],
 ['duplicate',r=>{r.checks[1]=r.checks[0]}],['nonzero',r=>{r.checks[0].exitCode=1}],
 ['non numeric result',r=>{r.checks[0].exitCode='0'}],['sparse receipt',r=>{delete r.checks[0]}]
]) test(name,()=>{const r=JSON.parse(JSON.stringify(receipt));mutate(r);assert.equal(validate(r,expected),false)});
for(const [name,checks] of [['empty',[]],['sparse',new Array(1).concat(ids.slice(1))],['duplicated',[ids[0],ids[0],...ids.slice(2)]]])
 test('invalid required checks: '+name,()=>assert.equal(validate(receipt,{...expected,checks}),false));

test('receipt cannot shorten the independently fixed check list',()=>assert.equal(validate({...receipt,checks:receipt.checks.slice(0,1)},expected),false));
