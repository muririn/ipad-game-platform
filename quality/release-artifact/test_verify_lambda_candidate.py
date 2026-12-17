import io,json,unittest,zipfile
from datetime import datetime,timezone
from verify_lambda_candidate import verify,sha,REPO

def zipped(entries):
    out=io.BytesIO()
    with zipfile.ZipFile(out,'w',compression=zipfile.ZIP_DEFLATED) as z:
        for k,v in entries.items(): z.writestr(k,v)
    return out.getvalue()

def fixture():
    c='f'*40
    payload=zipped({'index.mjs':'export const handler=()=>0','THIRD-PARTY-NOTICES.txt':'fixture'})
    m={'zip':{'name':'lambda.zip','sha256':sha(payload),'bytes':len(payload)}}
    outer={'source-sha.txt':(c+'\n').encode(),'manifest.json':json.dumps(m).encode(),'lambda.zip':payload}
    raw=zipped(outer)
    pin=dict(repo_id=12,workflow_id=13,commit=c,run_id=14,attempt=1,artifact_id=15,archive_sha256=sha(raw),lambda_sha256=sha(payload))
    repo=dict(id=12,full_name=REPO,private=True)
    run=dict(id=14,workflow_id=13,run_attempt=1,event='push',path='.github/workflows/verify.yml',head_branch='main',head_sha=c,status='completed',conclusion='success',repository=dict(repo),head_repository=dict(repo))
    art=dict(id=15,name=f'ipad-lambda-candidate-{c}-1',expired=False,expires_at='2030-01-01T00:00:00Z',size_in_bytes=len(raw),digest='sha256:'+sha(raw),workflow_run=dict(id=14,repository_id=12,head_repository_id=12,head_branch='main',head_sha=c))
    return pin,run,art,raw,outer

class Test(unittest.TestCase):
    def call(self,p,r,a,b): return verify(p,{'ref':'refs/heads/main','object':{'sha':p['commit'],'type':'commit'}},r,a,b,datetime(2027,1,1,tzinfo=timezone.utc))
    def test_match_only(self):
        self.assertEqual(self.call(*fixture()[:4]),'MATCH_ONLY_NO_DEPLOY')
    def test_stale_head(self):
        p,r,a,b,_=fixture()
        h={'ref':'refs/heads/main','object':{'sha':'0'*40,'type':'commit'}}
        with self.assertRaises(ValueError): verify(p,h,r,a,b,datetime(2027,1,1,tzinfo=timezone.utc))
    def test_scope_rejections(self):
        for path,value in [('event','pull_request'),('path','other'),('head_branch','feature'),('head_sha','0'*40),('conclusion','failure'),('run_attempt',2),('workflow_id',18)]:
            with self.subTest(path=path):
                p,r,a,b,_=fixture();r[path]=value
                with self.assertRaises(ValueError): self.call(p,r,a,b)
    def test_artifact_and_fork(self):
        for setter in [lambda r,a:r['head_repository'].update(id=77),lambda r,a:a.update(expired=True),lambda r,a:a.update(id=2),lambda r,a:a.update(name='similar'),lambda r,a:a.update(expires_at='2027-01-01T00:00:00Z'),lambda r,a:a['workflow_run'].update(head_repository_id=9),lambda r,a:a.update(digest='sha256:'+'0'*64)]:
            p,r,a,b,_=fixture();setter(r,a)
            with self.assertRaises(ValueError): self.call(p,r,a,b)
    def test_archive_tamper(self):
        p,r,a,b,_=fixture()
        with self.assertRaises(ValueError): self.call(p,r,a,b[:-1]+b'X')
    def test_independent_inner_pin_and_scope(self):
        for what in ['new_payload','unexpected_file','wrong_commit','bad_manifest']:
            p,r,a,_,o=fixture()
            if what=='new_payload': o['lambda.zip']=zipped({'index.mjs':'changed','THIRD-PARTY-NOTICES.txt':'same'})
            if what=='unexpected_file': o['../output']=b'x'
            if what=='wrong_commit': o['source-sha.txt']=('5'*40+'\n').encode()
            if what=='bad_manifest': o['manifest.json']=b'{"zip":{},"zip":{}}'
            b=zipped(o);p['archive_sha256']=sha(b);a.update(digest='sha256:'+sha(b),size_in_bytes=len(b))
            with self.assertRaises(ValueError): self.call(p,r,a,b)

if __name__=='__main__': unittest.main()
