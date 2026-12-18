import {Buffer} from 'node:buffer';
import {env} from 'node:process';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,renameSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {validate,blob,sha256} from './validate.mjs';
const path='source/scene.mjs', second='source/extra.mjs';
const before=Buffer.from('export const scene = 1;\n'), after=Buffer.from('export const scene = 2;\n');
function setup(t){
 const root=mkdtempSync(join(tmpdir(),'handoff277-test-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const git=args=>execFileSync('git',args,{cwd:root,stdio:['ignore','pipe','pipe'],env:{PATH:env.PATH,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_AUTHOR_DATE:'2026-12-18T12:00:00Z',GIT_COMMITTER_DATE:'2026-12-18T12:00:00Z'}});
 git(['init','-q','--object-format=sha1']);
 mkdirSync(join(root,'source'));
 writeFileSync(join(root,path),before);
 git(['add',path]);git(['-c','user.name=Synthetic fixture','-c','user.email=fixture@example.invalid','commit','-qm','synthetic source']);
 const baseCommit=git(['rev-parse','HEAD']).toString().trim();
 const policy={issue:277,baseCommit,paths:[path]};
 const diff=[
  'diff --git a/'+path+' b/'+path,
  'index '+blob(before).slice(0,8)+'..'+blob(after).slice(0,8)+' 100644',
  '--- a/'+path,'+++ b/'+path,'@@ -1 +1 @@',
  '-export const scene = 1;','+export const scene = 2;','',
 ].join('\n');
 function input(body=diff){
  const patch=Buffer.from(body);
  return {worktree:root,policy:{...policy,paths:[...policy.paths],diffSha256:sha256(patch)},patch,manifest:{v:1,issue:277,baseCommit,diffSha256:sha256(patch),evidence:'unit',verify:['node --test synthetic.test.mjs'],files:[{path,before:blob(before),after:blob(after)}]}};
 }
 return {root,git,input,diff};
}
test('accepts exact bytes and leaves actual consult-only source unchanged',t=>{
 const {root,input}=setup(t);
 const result=validate(input());
 assert.deepEqual(result.paths,[path]);
 assert.equal(result.commandsExecuted,false);
 assert.deepEqual(readFileSync(join(root,path)),before);
});
test('new safe source verified without creating it in the original tree',t=>{
 const {root,input}=setup(t);
 const text=Buffer.from('export const newScene = 3;\n');
 const s=input(['diff --git a/'+second+' b/'+second,'new file mode 100644',
  'index 00000000..'+blob(text).slice(0,8),'--- /dev/null','+++ b/'+second,'@@ -0,0 +1 @@','+export const newScene = 3;',''].join('\n'));
 s.policy.paths=[second];s.manifest.files=[{path:second,before:null,after:blob(text)}];
 assert.deepEqual(validate(s).paths,[second]);
 assert.throws(()=>readFileSync(join(root,second)),{code:'ENOENT'});
});
test('rejects base disagreement even when both package/base metadata match a different commit',t=>{
 const {input}=setup(t);const x=input();x.policy.baseCommit=x.manifest.baseCommit='e'.repeat(40);
 assert.throws(()=>validate(x),/actual Git base/);
});
test('rejects wrong candidate issue before invoking Git',t=>{
 const {input}=setup(t);const x=input();x.manifest.issue=999;
 assert.throws(()=>validate(x),/issue or trusted base/);
});
test('rejects patch tampering before applying',t=>{
 const {input}=setup(t);const x=input();x.patch=Buffer.from(x.patch.toString().replace('2;','3;'));
 assert.throws(()=>validate(x),/diff digest mismatch/);
});
test('rejects different digest even if untrusted metadata was recomputed',t=>{
 const {input,diff}=setup(t);const x=input(diff.replace('2;','3;'));x.policy.diffSha256=sha256(Buffer.from(diff));
 assert.throws(()=>validate(x),/independently pinned diff/);
});
test('rejects traversal in manifest and in Git headers despite correct supplied digest',t=>{
 const {input,diff}=setup(t);
 const x=input();x.manifest.files[0].path='source/../scene.mjs';assert.throws(()=>validate(x),/unapproved source path/);
 const y=input(diff.replaceAll(path,'source/../scene.mjs'));assert.throws(()=>validate(y),/unauthorized/);
});
test('rejects out-of-policy path and unsupported rename/type metadata',t=>{
 const {input,diff}=setup(t);
 assert.throws(()=>validate(input(diff.replaceAll(path,second))),/unauthorized/);
 assert.throws(()=>validate(input(diff.replace('--- a/','old mode 100755\n--- a/'))),/unsupported patch metadata/);
});
test('rejects both intermediate and endpoint symlinks before touching targets',t=>{
 const {root,input}=setup(t);
 renameSync(join(root,'source'),join(root,'real'));
 symlinkSync(join(root,'real'),join(root,'source'));
 assert.throws(()=>validate(input()),/symlink rejected/);
 rmSync(join(root,'source'));renameSync(join(root,'real'),join(root,'source'));
 renameSync(join(root,path),join(root,'elsewhere'));
 symlinkSync(join(root,'elsewhere'),join(root,path));
 assert.throws(()=>validate(input()),/symlink rejected/);
});
test('rejects altered local baseline and incorrect candidate blob',t=>{
 const {root,input}=setup(t);
 writeFileSync(join(root,path),'different local change\n');
 assert.throws(()=>validate(input()),/worktree base blob/);
 writeFileSync(join(root,path),before);const x=input();x.manifest.files[0].after='e'.repeat(40);
 assert.throws(()=>validate(x),/target blob/);
});
test('private preview HTML and broad/self-declared approval fail closed',t=>{
 const {input}=setup(t);const x=input();x.policy.paths=['source/private.html'];
 assert.throws(()=>validate(x),/invalid trusted path set/);
 const y=input();y.policy.paths=[path,second];
 assert.throws(()=>validate(y),/file count mismatch/);
});


test('requires an independently supplied digest, not merely the manifest copy',t=>{
 const {input}=setup(t);const x=input();delete x.policy.diffSha256;
 assert.throws(()=>validate(x),/invalid trusted policy/);
});
