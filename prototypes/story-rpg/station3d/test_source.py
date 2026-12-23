import unittest
from pathlib import Path
from compose import compose,d,OVERLAY,git_root_for
from tempfile import TemporaryDirectory
import subprocess
import sys
from hashlib import sha256
from unittest.mock import patch
from contextlib import redirect_stdout
from io import StringIO
import compose as composer

# The optional ticket is a Boolean marker, never an authentication token.
# Permit only the existing literal key and exact reads/write of the marker.
TICKET_KEY_DECL = "const ticketKey='empty-seat-station3d:optional-ticket:v1';"
TICKET_ACCESS = (
    "try{ticketFound=globalThis.localStorage?.getItem(ticketKey)==='1';}catch{/* Storage is optional. */}",
    " try{globalThis.localStorage?.setItem(ticketKey,'1');saved=globalThis.localStorage?.getItem(ticketKey)==='1';}catch{/* Report unavailable storage below. */}",
)

def without_optional_ticket_marker(name, source):
    if name != 'game.js':
        return source
    lines = source.splitlines()
    if lines.count(TICKET_KEY_DECL) != 1 or any(lines.count(line) != 1 for line in TICKET_ACCESS):
        raise AssertionError('Optional ticket marker no longer matches the reviewed key/read/write contract')
    return '\n'.join(line for line in lines if line not in TICKET_ACCESS)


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

    def test_final_overlay_verification_preserves_outputs(self):
        fixture=('<!doctype html><html><head><meta http-equiv="Content-Security-Policy" '
                 'content="script-src self; style-src self;"><style>body{margin:0}</style>'
                 '</head><body><main><section><div><button id="confirm-new" type="button">'
                 '記録を残したまま新しく始める</button></div></section></main></body></html>')
        initial=fixture.encode()
        station=composer.standalone(fixture)
        recovered=composer.recover(fixture,station)
        expected=composer.defend(recovered).encode()
        pins=dict(V46=sha256(initial).hexdigest(), STATION=sha256(station.encode()).hexdigest(),
                  RECOVERY=sha256(recovered.encode()).hexdigest())
        with TemporaryDirectory() as td:
            directory=Path(td)
            baseline=directory/'input.html'
            baseline.write_bytes(initial)
            existing=directory/'existing.html'
            existing.write_bytes(bytes((0,255,42)))
            new=directory/'new.html'

            def snapshot():
                return {f.name:f.read_bytes() for f in directory.iterdir()}

            def run(target):
                with patch.object(sys,'argv',['compose.py','--v46',str(baseline),'--out',str(target)]):
                    composer.main()

            before=snapshot()
            with patch.multiple(composer,**pins,OVERLAY='0'*64), redirect_stdout(StringIO()) as output:
                for target in (existing,new):
                    with self.subTest(target=target.name):
                        with self.assertRaisesRegex(ValueError,'^defensive overlay digest mismatch$'):
                            run(target)
                        self.assertEqual(snapshot(),before)
                self.assertEqual(output.getvalue(),'')

            with patch.multiple(composer,**pins,OVERLAY=sha256(expected).hexdigest()):
                with redirect_stdout(StringIO()):
                    run(new)
                self.assertEqual(snapshot(),{**before,new.name:expected})
                self.assertIn(b'id="confirm-new"',new.read_bytes())
                self.assertIn(b'id="station-launch-note"',new.read_bytes())
                with self.assertRaises(FileExistsError):
                    run(new)
                self.assertEqual(snapshot(),{**before,new.name:expected})

    def test_source_contains_no_embedded_art_or_saved_tokens(self):
        for p in d.iterdir():
            if p.suffix not in ('.html','.js','.css'):
                continue
            contents=p.read_text(encoding='utf-8')
            self.assertNotIn('base64,',contents,p.name)
            self.assertNotIn('localStorage',without_optional_ticket_marker(p.name,contents),p.name)
            self.assertNotIn('fetch(',contents,p.name)
            self.assertNotIn('https://',contents,p.name)
            self.assertNotIn('<iframe',contents,p.name)

    def test_ticket_marker_exception_is_exact(self):
        source=(d/'game.js').read_text(encoding='utf-8')
        self.assertNotIn('localStorage',without_optional_ticket_marker('game.js',source))
        self.assertIn('localStorage',without_optional_ticket_marker('portal.js',source))
        for changed in (
            source.replace('optional-ticket:v1','auth-token:v1'),
            source.replace("setItem(ticketKey,'1')","setItem(ticketKey,token)"),
            source+'\n'+TICKET_ACCESS[0],
        ):
            with self.assertRaises(AssertionError):
                without_optional_ticket_marker('game.js',changed)
        added=source+"\nlocalStorage.setItem('session',token);"
        self.assertIn('localStorage',without_optional_ticket_marker('game.js',added))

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
