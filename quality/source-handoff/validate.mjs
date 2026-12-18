import {Buffer} from 'node:buffer';
import {env} from 'node:process';
import {TextDecoder} from 'node:util';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {closeSync,constants,fstatSync,lstatSync,mkdirSync,mkdtempSync,openSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {tmpdir} from 'node:os';

const HEX40=/^[0-9a-f]{40}$/;
const HEX64=/^[0-9a-f]{64}$/;
const MAX=64*1024;
const approvedType=/\.(?:mjs|js|ts|py|css|md)$/;
const flags={GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_SYSTEM:'/dev/null',GIT_OPTIONAL_LOCKS:'0',GIT_ATTR_NOSYSTEM:'1'};
export const sha256=b=>createHash('sha256').update(b).digest('hex');
export const blob=b=>createHash('sha1').update(Buffer.from('blob '+b.length+'\0')).update(b).digest('hex');
function need(ok,why){if(!ok)throw new Error(why);}
function git(cwd,args,input){
 try{return execFileSync('git',args,{cwd,input,stdio:['pipe','pipe','pipe'],maxBuffer:MAX,env:{PATH:env.PATH,...flags}});}
 catch{throw new Error('Git rejected a required local check');}
}
function pathOK(p){
 return typeof p==='string'&&p.length<=180&&approvedType.test(p)&&
 p.split('/').every(s=>/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(s)&&!s.endsWith('.')&&s.toLowerCase()!=='.git');
}
function entry(root,p,mayBeMissing=false){
 let f=root;const segments=p.split('/');
 for(let i=0;i<segments.length;i++){
  f=join(f,segments[i]);
  let st;
  try{st=lstatSync(f);}catch(e){if(e.code==='ENOENT'&&mayBeMissing)return null;throw e;}
  need(!st.isSymbolicLink(),'symlink rejected');
  if(i<segments.length-1)need(st.isDirectory(),'intermediate source is not a directory');
  else need(st.isFile()&&st.nlink===1&&st.size<=MAX,'only bounded ordinary files are allowed');
 }
 return f;
}
function readChecked(file){
 need(realpathSync(file)===file,'symlink path changed');
 const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const st=fstatSync(fd);
  need(st.isFile()&&st.nlink===1&&st.size<=MAX,'only bounded ordinary files are allowed');
  return readFileSync(fd);
 }finally{closeSync(fd);}
}
function text(b){
 need(Buffer.isBuffer(b)&&b.length<=MAX&&!b.includes(0),'bounded text required');
 return new TextDecoder('utf-8',{fatal:true}).decode(b);
}
function indexPatch(raw,scope){
 const data=text(raw);
 need(data.endsWith('\n')&&!data.includes('\r'),'canonical LF-only diff required');
 const changed=new Set();let here=null,hunk=false;
 for(const line of data.slice(0,-1).split('\n')){
  if(line.startsWith('diff --git ')){
   const m=/^diff --git a\/([^ ]+) b\/([^ ]+)$/.exec(line);
   need(m&&m[1]===m[2]&&pathOK(m[1])&&scope.has(m[1])&&!changed.has(m[1]),'unauthorized, duplicate or malformed path');
   if(here)need(hunk,'change lacks a text hunk');
   here=m[1];hunk=false;changed.add(here);continue;
  }
  need(here,'patch metadata before declared path');
  if(/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@(?: .*)?$/.test(line)){hunk=true;continue;}
  if(hunk){need(/^[ +-]/.test(line)||line==='\\ No newline at end of file','unsupported patch line');continue;}
  const initial=scope.get(here).before===null;
  need(/^index [0-9a-f]{7,40}\.\.[0-9a-f]{7,40}(?: 100644)?$/.test(line)||
    (initial&&line==='new file mode 100644')||
    line===(initial?'--- /dev/null':'--- a/'+here)||line==='+++ b/'+here,
    'unsupported patch metadata or target');
 }
 need(hunk&&changed.size===scope.size,'incomplete path manifest');
}
export function validate({worktree,policy,manifest,patch}){
 // Policy is supplied by the trusted reviewer, separate from the offered package.
 need(policy&&HEX40.test(policy.baseCommit)&&HEX64.test(policy.diffSha256)&&Number.isInteger(policy.issue)&&Array.isArray(policy.paths),'invalid trusted policy');
 need(policy.paths.length>0&&policy.paths.length<=12&&policy.paths.every(pathOK)&&new Set(policy.paths.map(p=>p.toLowerCase())).size===policy.paths.length,'invalid trusted path set');
 need(manifest?.v===1&&manifest.issue===policy.issue&&manifest.baseCommit===policy.baseCommit,'issue or trusted base mismatch');
 need(HEX64.test(manifest.diffSha256)&&Buffer.isBuffer(patch)&&patch.length<=MAX&&sha256(patch)===manifest.diffSha256,'diff digest mismatch');
 need(Array.isArray(manifest.verify)&&manifest.verify.length>=1&&manifest.verify.length<=12&&manifest.verify.every(s=>typeof s==='string'&&s.length<=180&&Array.from(s).every(ch=>ch.charCodeAt(0)>=32)),'verification instructions missing');
 need(['source','unit','browser-local','hardware'].includes(manifest.evidence),'evidence label missing');
 need(policy.diffSha256===manifest.diffSha256,'not the independently pinned diff');
 need(Array.isArray(manifest.files)&&manifest.files.length===policy.paths.length,'file count mismatch');
 const authorized=new Set(policy.paths),scope=new Map();
 for(const item of manifest.files){
  need(item&&pathOK(item.path)&&authorized.has(item.path)&&!scope.has(item.path),'unapproved source path');
  need((item.before===null||HEX40.test(item.before))&&HEX40.test(item.after),'baseline or target blob digest invalid');
  scope.set(item.path,item);
 }
 indexPatch(patch,scope);
 const root=resolve(worktree);
 need(realpathSync(root)===root&&lstatSync(root).isDirectory(),'worktree path is not canonical');
 const sub=git(root,['rev-parse','--show-toplevel']).toString().trim();
 need(sub===root&&git(root,['rev-parse','--verify','HEAD']).toString().trim()===policy.baseCommit,'actual Git base mismatch');
 // Apply only to a private scratch directory containing approved, signed-off sources.
 const tmp=realpathSync(tmpdir());
 need(tmp!==root&&!tmp.startsWith(root+'/'),'validation scratch cannot be inside the candidate worktree');
 const stage=mkdtempSync(join(tmp,'handoff277-'));
 try{
  for(const [p,{before}] of scope){
   const current=entry(root,p,before===null);
   if(before===null){
    need(current===null,'new candidate path already exists');
    const tree=git(root,['ls-tree','-z',policy.baseCommit,'--',p]);
    need(tree.length===0,'new candidate path exists in frozen base');
    continue;
   }
   const tree=git(root,['ls-tree','-z',policy.baseCommit,'--',p]).toString('utf8');
   need(tree==='100644 blob '+before+'\t'+p+'\0','exact base tree blob mismatch');
   const original=readChecked(current);text(original);need(blob(original)===before,'worktree base blob mismatch');
   const out=join(stage,p);mkdirSync(dirname(out),{recursive:true,mode:0o700});writeFileSync(out,original,{mode:0o600});
  }
  const paths=git(stage,['apply','--numstat','-z','-'],patch).toString('utf8').split('\0').filter(Boolean);
  need(paths.length===scope.size,'Git changed path count mismatch');
  const decoded=paths.map(x=>/^\d+\t\d+\t(.+)$/.exec(x)?.[1]);
  need(decoded.every(p=>scope.has(p))&&new Set(decoded).size===scope.size,'Git changed paths diverge');
  git(stage,['apply','--check','--whitespace=error','-'],patch);
  git(stage,['apply','--whitespace=error','-'],patch);
  for(const [p,{after}] of scope){const body=readChecked(entry(stage,p));text(body);need(blob(body)===after,'target blob mismatch');}
  return {issue:policy.issue,baseCommit:policy.baseCommit,diffSha256:manifest.diffSha256,evidence:manifest.evidence,paths:[...scope.keys()].sort(),commandsExecuted:false};
 }finally{rmSync(stage,{recursive:true,force:true});}
}
