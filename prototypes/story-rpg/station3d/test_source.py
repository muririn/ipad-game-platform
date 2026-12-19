import unittest
from pathlib import Path
from compose import compose,d,OVERLAY,git_root_for
from tempfile import TemporaryDirectory
import subprocess
import sys
from hashlib import sha256

class Contract(unittest.TestCase):
    def test_rejects_a_non_v46_document_before_source_transform(self):
        with self.assertRaisesRegex(ValueError,'v46 input digest mismatch'):
            compose(b'<!doctype html><h1>not the baseline</h1>')

    def test_cli_rejects_unpinned_v46_without_creating_or_replacing_output(self):
        with TemporaryDirectory() as td:
            directory=Path(td)
            baseline=directory/'input.html'
            baseline.write_bytes(b'<h1>not the authorized export</h1>')
            present=directory/'existing.html'
            sentinel=b'existing output\x00\xff'
            present.write_bytes(sentinel)
            missing=directory/'absent.html'
            for target in (present,missing):
                with self.subTest(target=target.name):
                    result=subprocess.run(
                        [sys.executable,'-B',str(d/'compose.py'),
                         '--v46',str(baseline),'--out',str(target)],
                        capture_output=True,text=True,check=False,timeout=10,
                    )
                    self.assertNotEqual(result.returncode,0)
                    self.assertIn('v46 input digest mismatch',result.stderr)
                    self.assertNotIn('output SHA256',result.stdout)
                    self.assertEqual(baseline.read_bytes(),b'<h1>not the authorized export</h1>')
                    self.assertEqual(present.read_bytes(),sentinel)
                    self.assertFalse(missing.exists())

    def test_source_contains_no_embedded_art_or_saved_tokens(self):
        for p in d.iterdir():
            if p.suffix not in ('.html','.js','.css'):
                continue
            contents=p.read_text(encoding='utf-8')
            self.assertNotIn('base64,',contents,p.name)
            self.assertNotIn('localStorage',contents,p.name)
            self.assertNotIn('fetch(',contents,p.name)
            self.assertNotIn('https://',contents,p.name)
            self.assertNotIn('<iframe',contents,p.name)

    def test_git_root_ignores_empty_marker_but_guards_real_and_linked_worktrees(self):
        with TemporaryDirectory() as td:
            base=Path(td)
            dummy=base/'empty'
            (dummy/'.git').mkdir(parents=True)
            source=dummy/'prototypes'/'game'
            source.mkdir(parents=True)
            self.assertNotEqual(git_root_for(source),dummy)
            normal=base/'normal'
            subprocess.run(['git','init','-q',str(normal)],check=True)
            source=normal/'prototypes'/'game'
            source.mkdir(parents=True)
            self.assertEqual(git_root_for(source),normal)
            linked=base/'linked'
            subprocess.run(['git','-C',str(normal),'-c','user.name=Test','-c','user.email=test@local.invalid','commit','-q','--allow-empty','-m','Fixture'],check=True)
            subprocess.run(['git','-C',str(normal),'worktree','add','--detach','-q',str(linked)],check=True)
            source=linked/'prototypes'/'game'
            source.mkdir(parents=True)
            self.assertTrue((linked/'.git').is_file())
            self.assertEqual(git_root_for(source),linked)

    def test_boot_contract_source_is_fail_closed_without_renderer(self):
        js=(d/'portal.js').read_text(encoding='utf-8')
        guard="const missing=typeof window.mountStation192!=='function';"
        deadline="timer=setTimeout(()=>fail(g,missing?'missing':'deadline'),4000);"
        missing="if(missing)return;"
        mount="const cleanup=window.mountStation192(host,"
        self.assertLess(js.index(guard),js.index(deadline))
        self.assertLess(js.index(deadline),js.index(missing))
        self.assertLess(js.index(missing),js.index(mount))
        self.assertIn('if(g!==generation||!portal.open)return',js)
        self.assertNotIn('location.reload',js)
        self.assertEqual(len(OVERLAY),64)

if __name__=='__main__': unittest.main()
