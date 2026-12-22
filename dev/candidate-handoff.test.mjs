import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdtempSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import process from 'node:process';
import {test} from 'vitest';
import {verifyCandidateHandoff} from './candidate-handoff.mjs';

const repo='muririn/ipad-game-platform';
const branch='issue-460-synthetic';
const hold={status:'HOLD'};
const run=(cwd,...args)=>execFileSync('git',['-c','commit.gpgsign=false','-c','core.hooksPath=/dev/null',...args],{
  cwd,stdio:['ignore','pipe','pipe'],env:{PATH:process.env.PATH,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'},
}).toString().trim();

test('retain only the approved Issue branch, restore to fresh clone, verify exact Git files and reject drift',()=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'candidate-handoff-')));
  const author=join(root,'author'), bare=join(root,'origin'), clone=join(root,'clone'), input=join(root,'input.json');
  try{
    run(root,'init','--initial-branch=main',author);
    run(author,'config','user.name','Fixture');
    run(author,'config','user.email','fixture@example.invalid');
    writeFileSync(join(author,'source.mjs'),'export const value = 1;\n');
    run(author,'add','source.mjs');
    run(author,'commit','-m','Base fixture');
    const base=run(author,'rev-parse','HEAD'), baseTree=run(author,'rev-parse','HEAD^{tree}');
    const before=run(author,'rev-parse','HEAD:source.mjs');
    run(author,'checkout','-b',branch);
    writeFileSync(join(author,'source.mjs'),'export const value = 2;\n');
    writeFileSync(join(author,'test.mjs'),'export const expected = 2;\n');
    run(author,'add','source.mjs','test.mjs');
    run(author,'commit','-m','Approved synthetic candidate');
    const head=run(author,'rev-parse','HEAD'), tree=run(author,'rev-parse','HEAD^{tree}');
    const files=[
      {path:'source.mjs',mode:'100644',before,after:run(author,'rev-parse','HEAD:source.mjs')},
      {path:'test.mjs',mode:'100644',before:null,after:run(author,'rev-parse','HEAD:test.mjs')},
    ];
    const expected={repository:repo,issue:460,branch,base,baseTree,tree,files};
    const observed={repository:repo,branch,head};
    // Local bare fixture stands in for the already approved repository.
    run(root,'clone','--bare',author,bare);
    rmSync(author,{recursive:true,force:true});
    run(root,'clone','--no-checkout','--single-branch','--branch',branch,bare,clone);
    assert.deepEqual(verifyCandidateHandoff(clone,{expected,observed}),hold);
    run(clone,'remote','set-url','origin','https://github.com/'+repo+'.git');
    const good={status:'READY_TO_RETEST',issue:460,head,tree};
    assert.deepEqual(verifyCandidateHandoff(clone,{expected,observed}),good);
    for(const bad of [
      {...expected,baseTree:'b'.repeat(40)}, {...expected,base:'b'.repeat(40)}, {...expected,tree:'a'.repeat(40)},
      {...expected,files:files.slice(0,1)}, {...expected,files:[files[0],{...files[1],mode:'100755'}]},
      {...expected,files:[{...files[0],before:'c'.repeat(40)},files[1]]},
      {...expected,files:[{...files[0],after:'d'.repeat(40)},files[1]]}, {...expected,issue:461},
    ]) assert.deepEqual(verifyCandidateHandoff(clone,{expected:bad,observed}),hold);
    assert.deepEqual(verifyCandidateHandoff(clone,{expected,observed:{...observed,repository:'other/project'}}),hold);
    assert.deepEqual(verifyCandidateHandoff(clone,{expected,observed:{...observed,head:base}}),hold);
    writeFileSync(input,JSON.stringify({expected,observed}));
    const cli=()=>spawnSync(process.execPath,['dev/candidate-handoff.mjs',clone,input],{encoding:'utf8'});
    const valid=cli();
    assert.equal(valid.status,0);
    assert.deepEqual(JSON.parse(valid.stdout),good);
    run(clone,'update-ref','-d','refs/remotes/origin/'+branch);
    const missing=cli();
    assert.equal(missing.status,2);
    assert.deepEqual(JSON.parse(missing.stdout),hold);
    assert.equal(missing.stderr,'');
  }finally{rmSync(root,{recursive:true,force:true});}
});
