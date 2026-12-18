import {Buffer} from 'node:buffer';
import {expect,it} from 'vitest';
import {inspectDeterministicFix} from './deterministic-fix.mjs';
const pinned={base:'a'.repeat(40),head:'b'.repeat(40)};
const bytes = s => Buffer.from(s,'utf8');
function example(overrides = {}) {
  const patch={path:'src/Breakout.tsx',operation:'modify',beforeMode:'100644',afterMode:'100644',
    before:bytes('export function fixture(){return 42;}'),
    after:bytes('export function fixture(){return 42;}\n'),...overrides};
  return {...pinned,changes:[patch]};
}

it('recognizes the one mechanical recipe without declaring CI or release success',()=>{
  expect(inspectDeterministicFix(example(),pinned)).toMatchObject({
    status:'OFFLINE_FIX_MATCH_ONLY',recipe:'restore-final-lf-after-closure',...pinned,
    beforeSha256:expect.stringMatching(/^[a-f0-9]{64}$/),afterSha256:expect.stringMatching(/^[a-f0-9]{64}$/),
  });
});
it('refuses different revisions, unknown or duplicate paths, non-normal entries and wrong action',()=>{
  const p=example();
  expect(inspectDeterministicFix(p,{...pinned,head:'c'.repeat(40)}).reason).toBe('REVISION');
  for(const edit of [{path:'src/auth/game-api.ts'},{path:'../src/Breakout.tsx'},{operation:'delete'},{afterMode:'120000'}]){
    expect(inspectDeterministicFix(example(edit),pinned).reason).toBe('SCOPE');
  }
  p.changes.push(p.changes[0]);
  expect(inspectDeterministicFix(p,pinned).reason).toBe('SCOPE');
});
it('rejects additions, no-ops and even tiny behavior changes in the approved file',()=>{
  for(const after of ['export function fixture(){return 43;}\n','export function fixture(){return 42;}\n\n',
    'export function fixture(){return 42;}','export function fixture(){return 42;}\r\n']){
    expect(inspectDeterministicFix(example({after:bytes(after)}),pinned).reason).toBe('NOT_DETERMINISTIC_RECIPE');
  }
  expect(inspectDeterministicFix(example({before:Buffer.from([0,125])}),pinned).reason).toBe('SOURCE_BYTES');
});
