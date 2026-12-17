"""Offline byte/scope check for a private Actions artifact, NOT deployment authorization."""
import hashlib
import io
import json
import re
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path

MAX = 10 * 1024 * 1024
REPO = "muririn/ipad-game-platform"

def require(value):
    if not value:
        raise ValueError("HOLD: candidate mismatch")

def sha(data):
    return hashlib.sha256(data).hexdigest()

def unique(pairs):
    obj = {}
    for k, v in pairs:
        require(k not in obj)
        obj[k] = v
    return obj

def members(raw, limits):
    require(0 < len(raw) <= MAX)
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        entries = z.infolist()
        require(len(entries) == len(limits) and {i.filename for i in entries} == set(limits))
        result = {}
        for i in entries:
            require(i.orig_filename == i.filename and not i.is_dir() and not i.flag_bits & 1)
            require(i.compress_type in (zipfile.ZIP_STORED,zipfile.ZIP_DEFLATED))
            require(0 < i.file_size <= limits[i.filename])
            require((i.external_attr >> 16) & 0o170000 in (0,0o100000))
            with z.open(i) as f:
                b = f.read(limits[i.filename]+1)
            require(len(b) == i.file_size)
            result[i.filename] = b
        return result

def verify(pin, head, run, art, raw, now):
    # pin comes from a protected independent release controller, NEVER the candidate.
    require(set(pin)=={'repo_id','workflow_id','commit','run_id','attempt','artifact_id','archive_sha256','lambda_sha256'})
    for k in ('repo_id','workflow_id','run_id','attempt','artifact_id'):
        require(type(pin[k]) is int and pin[k] > 0)
    commit=pin['commit']
    require(isinstance(commit,str) and re.fullmatch('[a-f0-9]{40}',commit))
    for k in ('archive_sha256','lambda_sha256'):
        require(isinstance(pin[k],str) and re.fullmatch('[a-f0-9]{64}',pin[k]))
    require(head['ref']=='refs/heads/main' and head['object']['type']=='commit' and head['object']['sha']==commit)
    for mode in ('repository','head_repository'):
        r=run[mode]
        require(r['full_name']==REPO and type(r['id']) is int and r['id']==pin['repo_id'] and r['private'] is True)
    require(run['path']=='.github/workflows/verify.yml' and run['event']=='push' and run['head_branch']=='main')
    require(run['head_sha']==commit and run['status']=='completed' and run['conclusion']=='success')
    for f,p in [('id','run_id'),('workflow_id','workflow_id'),('run_attempt','attempt')]:
        require(type(run[f]) is int and run[f]==pin[p])
    require(type(art['id']) is int and art['id']==pin['artifact_id'] and art['expired'] is False)
    require(art['name']==f"ipad-lambda-candidate-{commit}-{pin['attempt']}")
    require(type(art['size_in_bytes']) is int and art['size_in_bytes']==len(raw))
    end=datetime.fromisoformat(art['expires_at'].replace('Z','+00:00'))
    require(end.utcoffset() is not None and now.utcoffset() is not None and now<end)
    aw=art['workflow_run']
    require(aw['head_sha']==commit and aw['head_branch']=='main')
    for f,p in [('id','run_id'),('repository_id','repo_id'),('head_repository_id','repo_id')]:
        require(type(aw[f]) is int and aw[f]==pin[p])
    require(art['digest']=='sha256:'+pin['archive_sha256'] and sha(raw)==pin['archive_sha256'])
    outer=members(raw,{'lambda.zip':MAX,'manifest.json':512*1024,'source-sha.txt':41})
    require(outer['source-sha.txt']==(commit+'\n').encode('ascii'))
    runtime=outer['lambda.zip']
    require(sha(runtime)==pin['lambda_sha256'])
    m=json.loads(outer['manifest.json'],object_pairs_hook=unique)
    require(m['zip']=={'name':'lambda.zip','bytes':len(runtime),'sha256':pin['lambda_sha256']})
    members(runtime,{'index.mjs':MAX,'THIRD-PARTY-NOTICES.txt':MAX})
    return 'MATCH_ONLY_NO_DEPLOY'

def limited(path,limit):
    with Path(path).open('rb') as f:
        b=f.read(limit+1)
    require(len(b)<=limit)
    return b

def main(argv):
    try:
        require(len(argv)==5)
        pin,head,run,artifact=[json.loads(limited(p,512*1024),object_pairs_hook=unique) for p in argv[:4]]
        print(verify(pin,head,run,artifact,limited(argv[4],MAX),datetime.now(timezone.utc)))
        return 0
    except (ValueError,OSError,TypeError,KeyError,zipfile.BadZipFile,EOFError,RuntimeError,OverflowError,AttributeError):
        print('HOLD: evidence unavailable or mismatched',file=sys.stderr)
        return 2

if __name__=='__main__':
    sys.exit(main(sys.argv[1:]))
