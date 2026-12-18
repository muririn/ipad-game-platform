import hashlib, json, os, tempfile, unittest
from pathlib import Path
from stage_frontend import stage, MANIFEST, MAX_BYTES, FIXED
REV='2e70d2f055a4e816c766da626217a8056f6dbb20'
class Stage(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base=Path(self.tmp.name)
        self.build=self.base/'dist'
        self.stage=self.base/'temp'
        (self.build/'assets').mkdir(parents=True)
        for f in FIXED | {'assets/index-abcdefgh.css','assets/index-abcdefgh.js'}:
            (self.build/f).write_bytes(f.encode())
        self.stage.mkdir()
    def reject(self, change):
        change()
        with self.assertRaises((ValueError,OSError)):
            stage(self.build,self.stage,REV)
        self.assertEqual(list(self.stage.iterdir()),[])
    def test_roundtrip(self):
        out=stage(self.build,self.stage,REV)
        out2=stage(self.build,self.stage,REV)
        body=(out/MANIFEST).read_bytes()
        self.assertEqual(body,(out2/MANIFEST).read_bytes())
        value=json.loads(body)
        self.assertEqual(REV,value['revision'])
        self.assertEqual('static-artifact-only',value['assurance'])
        names=[e['path'] for e in value['files']]
        self.assertEqual(sorted(names),names)
        self.assertEqual(8,len(set(names)))
        for e in value['files']:
            data=(out/e['path']).read_bytes()
            self.assertEqual((self.build/e['path']).read_bytes(),data)
            self.assertEqual(len(data),e['bytes'])
            self.assertEqual(hashlib.sha256(data).hexdigest(),e['sha256'])
    def test_hidden(self):
        self.reject(lambda:(self.build/'assets'/'.hidden').write_bytes(b'x'))
    def test_link(self):
        def bad():
            (self.build/'index.html').unlink()
            (self.build/'index.html').symlink_to('sw.js')
        self.reject(bad)
    def test_fifo(self):
        def bad():
            (self.build/'index.html').unlink()
            os.mkfifo(self.build/'index.html')
        self.reject(bad)
    def test_hardlink(self):
        def bad():
            (self.build/'index.html').unlink()
            os.link(self.build/'sw.js',self.build/'index.html')
        self.reject(bad)
    def test_oversized(self):
        def bad():
            with (self.build/'index.html').open('wb') as f: f.truncate(MAX_BYTES)
        self.reject(bad)
    def test_invalid_path(self):
        def bad():
            next((self.build/'assets').glob('*.js')).rename(self.build/'assets'/'wrong.js')
        self.reject(bad)
    def test_bad_revision(self):
        with self.assertRaises(ValueError): stage(self.build,self.stage,'main')
        self.assertEqual(list(self.stage.iterdir()),[])
    def test_symlink_root(self):
        alias=self.base/'alias'
        alias.symlink_to(self.build,target_is_directory=True)
        with self.assertRaises(ValueError): stage(alias,self.stage,REV)
        self.assertEqual(list(self.stage.iterdir()),[])
    def test_reject_temp_inside_dist(self):
        with self.assertRaises(ValueError): stage(self.build,self.build/'assets',REV)
if __name__=='__main__': unittest.main(verbosity=2)
