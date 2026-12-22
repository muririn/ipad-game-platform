import {Buffer} from 'node:buffer';
import {execFileSync} from 'node:child_process';
import {closeSync, constants, fstatSync, openSync, readSync, realpathSync} from 'node:fs';
import {resolve} from 'node:path';
import process from 'node:process';
import {pathToFileURL} from 'node:url';

const repo='muririn/ipad-game-platform';
const origin='https://github.com/'+repo+'.git';
const oid=x=>typeof x==='string'&&/^(?!0{40}$)[a-f0-9]{40}$/.test(x);
const pathOK=x=>typeof x==='string'&&x.length<=180&&/\.(?:mjs|js|ts|py|css|md)$/.test(x)&&
  x.split('/').every(s=>/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(s)&&!s.endsWith('.'));
const hold=()=>({status:'HOLD'});
const maxBuffer=64*1024;

function git(cwd,...args){
  return execFileSync('git',['--no-replace-objects','-c','core.hooksPath=/dev/null',...args],{
    cwd,stdio:['ignore','pipe','pipe'],maxBuffer,timeout:5000,
    env:{PATH:process.env.PATH,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',
      GIT_OPTIONAL_LOCKS:'0',GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'},
  }).toString('utf8');
}

function declared(expected,observed){
  if(expected?.repository!==repo||observed?.repository!==repo||
     !Number.isSafeInteger(expected.issue)||expected.issue<=0||expected.issue>9999999999||
     typeof expected.branch!=='string'||expected.branch.length>96||
     !new RegExp('^issue-'+expected.issue+'-[a-z][a-z0-9]*(?:-[a-z0-9]+)*$').test(expected.branch)||
     observed.branch!==expected.branch||![expected.base,expected.baseTree,expected.tree,observed.head].every(oid)||
     expected.base===observed.head||expected.baseTree===expected.tree||
     !Array.isArray(expected.files)||!expected.files.length||expected.files.length>12)return null;
  const result=new Map();
  for(const item of expected.files){
    if(!pathOK(item?.path)||item.mode!=='100644'||!oid(item.after)||
       (item.before!==null&&!oid(item.before))||item.before===item.after||
       result.has(item.path.toLowerCase()))return null;
    result.set(item.path.toLowerCase(),item);
  }
  return result;
}

function sameDiff(raw,files){
  const fields=raw.split('\0');
  if(fields.pop()!==''||fields.length!==files.size*2)return false;
  const matched=new Set();
  for(let i=0;i<fields.length;i+=2){
    const m=/^:(000000|100644) 100644 ([a-f0-9]{40}) ([a-f0-9]{40}) ([AM])$/.exec(fields[i]);
    const path=fields[i+1], key=path.toLowerCase(), row=files.get(key);
    if(!m||!row||row.path!==path||matched.has(key)||m[3]!==row.after)return false;
    if(row.before===null ? m[1]!=='000000'||m[2]!=='0'.repeat(40)||m[4]!=='A'
                         : m[1]!=='100644'||m[2]!==row.before||m[4]!=='M')return false;
    matched.add(key);
  }
  return matched.size===files.size;
}

// The expected ledger and observed branch head come from separate authorized
// readbacks. The clone's origin name and tracking ref are not authentication.
export function verifyCandidateHandoff(cwd,input){
  try {
    const {expected,observed}=input??{};
    const files=declared(expected,observed);
    if(!files)return hold();
    const root=resolve(cwd);
    if(realpathSync(root)!==root||git(root,'rev-parse','--show-toplevel').trim()!==root||
       git(root,'remote','get-url','--all','origin').trim()!==origin||
       git(root,'show-ref','--verify','--hash','refs/remotes/origin/'+expected.branch).trim()!==observed.head||
       git(root,'cat-file','-t',observed.head).trim()!=='commit'||
       git(root,'cat-file','-t',expected.base).trim()!=='commit')return hold();
    const headers=git(root,'cat-file','commit',observed.head).split('\n\n',1)[0].split('\n');
    if(headers[0]!=='tree '+expected.tree||
       headers.filter(h=>h.startsWith('parent ')).join('\n')!=='parent '+expected.base||
       git(root,'rev-parse','--verify',expected.base+'^{tree}').trim()!==expected.baseTree||
       !sameDiff(git(root,'diff-tree','-r','--no-ext-diff','--no-renames','--no-commit-id','--raw','--no-abbrev','-z',expected.base,observed.head),files))return hold();
    for(const row of files.values()){
      if(git(root,'cat-file','-t',row.after).trim()!=='blob'||
         (row.before!==null&&git(root,'cat-file','-t',row.before).trim()!=='blob'))return hold();
    }
    return {status:'READY_TO_RETEST',issue:expected.issue,head:observed.head,tree:expected.tree};
  }catch{return hold();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  let result=hold();
  try{
    if(process.argv.length===4){
      const fd=openSync(process.argv[3],constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const st=fstatSync(fd);
        if(st.isFile()&&st.size<=maxBuffer){
          const bytes=Buffer.alloc(maxBuffer+1);
          const length=readSync(fd,bytes,0,bytes.length,0);
          if(length===st.size)result=verifyCandidateHandoff(process.argv[2],JSON.parse(bytes.subarray(0,length).toString('utf8')));
        }
      }finally{closeSync(fd);}
    }
  }catch{/* Never print offered input, paths or Git error text. */}
  process.stdout.write(JSON.stringify(result)+'\n');
  if(result.status==='HOLD')process.exitCode=2;
}
