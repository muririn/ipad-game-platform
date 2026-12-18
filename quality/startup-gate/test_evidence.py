from hashlib import sha256
from tempfile import TemporaryDirectory
from pathlib import Path
from contextlib import redirect_stdout
import io,json,unittest
from evidence import EXPECTED,main,report,same_game_script
DATA=b'exact offline artifact'
SHA=sha256(DATA).hexdigest()
def matrix():
    return [{'width':w,'height':h,'case':k,'status':'pass','sha256':SHA} for w,h,k in sorted(EXPECTED)]
class GateTests(unittest.TestCase):
    def test_canonical_local_output_and_no_release(self):
        a=report(DATA,SHA,matrix())
        self.assertEqual(a,report(DATA,SHA,reversed(matrix())))
        self.assertEqual((a['cases_passed'],a['physical_safari'],a['publish_authorized']),(21,'pending',False))
    def test_requires_one_nonempty_unchanged_game_script(self):
        script = b'<script id="game">\nrun();\n</script>'
        self.assertTrue(same_game_script(script, script+b'<p>3D</p>'))
        empty = b'<script id="game">  </script>'
        for before, after in [(b'<p/>', b'<h1/>'), (script*2, script*2),
                              (script, script*2), (empty, empty),
                              (script, script.replace(b'run', b'alt'))]:
            with self.subTest(before=before, after=after):
                self.assertFalse(same_game_script(before, after))

    def test_hold(self):
        altered=[matrix()[:-1],matrix()+matrix()[:1],
                 [{**matrix()[0],'sha256':'a'*64}]+matrix()[1:],
                 [{**matrix()[0],'status':'skip'}]+matrix()[1:],
                 [{**matrix()[0],'physical_safari':'pass'}]+matrix()[1:],
                 [{**matrix()[0],'width':True}]+matrix()[1:]]
        for rows in altered:
            with self.subTest(len=len(rows),first=rows[0]):
                with self.assertRaises(ValueError):report(DATA,SHA,rows)
        with self.assertRaises(ValueError):report(DATA+b'x',SHA,matrix())
    def test_cli_fail_closed_without_stack_or_physical_claim(self):
        with TemporaryDirectory() as td:
            a,b=Path(td)/'a',Path(td)/'b';a.write_bytes(DATA);b.write_text('{invalid')
            logs=io.StringIO()
            with redirect_stdout(logs):self.assertEqual(main([str(a),SHA,str(b)]),2)
            self.assertEqual(json.loads(logs.getvalue()),{'status':'HOLD','reason':'invalid_inputs','physical_safari':'pending','publish_authorized':False})
