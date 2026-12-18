import unittest
from pathlib import Path
from compose import compose,d,OVERLAY,git_root_for
from tempfile import TemporaryDirectory
import subprocess
from hashlib import sha256

class Contract(unittest.TestCase):
    def test_rejects_a_non_v46_document_before_source_transform(self):
        with self.assertRaisesRegex(ValueError,'v46 input digest mismatch'):
            compose(b'<!doctype html><h1>not the baseline</h1>')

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
        self.assertIn('setTimeout(()=>fail(g),4000)',js)
        self.assertIn("if(typeof window.mountStation192!=='function')return",js)
        self.assertIn('if(g!==generation||!portal.open)return',js)
        self.assertNotIn('location.reload',js)
        self.assertEqual(len(OVERLAY),64)

if __name__=='__main__': unittest.main()
