from unittest import TestCase
from unittest.mock import patch
import subprocess
from scope import changed, select, SCRIPTS, registered
BASE='a'*40
HEAD='b'*40
MERGE='c'*40
TREE='d'*40
EVENT={'number':7,'pull_request':{'base':{'ref':'main','sha':BASE},'head':{'sha':HEAD}}}
ALL=tuple(SCRIPTS)
HEADERS=f'tree {TREE}\nparent {BASE}\nparent {HEAD}\nauthor synthetic\n\nmsg'.encode()
RAW=b'prototypes/story-rpg/clock-3d/room.mjs\0'

def git_result(headers=HEADERS, raw=RAW):
    def call(*args):
        if args[0]=='rev-parse':
            return TREE.encode()
        if args[0]=='cat-file':
            return headers
        if args[0]=='diff':
            if isinstance(raw,Exception):
                raise raw
            return raw
        raise AssertionError(args)
    return call

class ScopeTest(TestCase):
    def test_verified_paths_and_unknown(self):
        self.assertEqual(select(None),ALL)
        self.assertEqual(select([]),())
        self.assertEqual(select(['README.md']),())
        self.assertEqual(select(['prototypes/story-rpg/clock-3d/room.mjs']),('clock',))
        self.assertEqual(select(['prototypes/story-rpg/warehouse-3d/webgl_smoke.py']),('warehouse',))
        for p in ['quality/browser-smoke/chromedriver_fixture.py','.github/workflows/verify.yml','.github/workflows/verify-clock-webgl.yml']:
            self.assertEqual(select([p]),ALL)
    def test_pull_and_push_binding(self):
        with patch('scope.git',side_effect=git_result()):
            self.assertEqual(select(changed(EVENT,'pull_request','refs/pull/7/merge',MERGE)),('clock',))
            self.assertIsNone(changed(EVENT,'pull_request','refs/pull/8/merge',MERGE))
            self.assertEqual(select(changed({'before':BASE,'after':MERGE},'push','refs/heads/main',MERGE)),('clock',))
            self.assertIsNone(changed({'before':'e'*40,'after':MERGE},'push','refs/heads/main',MERGE))
    def test_incomplete_provenance_runs_all(self):
        for headers,raw in [(f'tree {TREE}\nparent {HEAD}\nparent {BASE}\n\n'.encode(),RAW),(HEADERS,b'unterminated'),(HEADERS,b'\xff\0'),(HEADERS,subprocess.CalledProcessError(1,'git'))]:
            with self.subTest(raw=raw),patch('scope.git',side_effect=git_result(headers,raw)):
                self.assertEqual(select(changed(EVENT,'pull_request','refs/pull/7/merge',MERGE)),ALL)
        with patch('scope.git',side_effect=git_result(raw=b'')):
            self.assertEqual(changed(EVENT,'pull_request','refs/pull/7/merge',MERGE),[])
    def test_new_fixture_cannot_evade_registration(self):
        registered()
        raw=b'\0'.join(p.encode() for p in [*SCRIPTS.values(),'prototypes/new-game/webgl_smoke.py'])+b'\0'
        with patch('scope.git',return_value=raw),self.assertRaisesRegex(ValueError,'registration'):
            registered()

    def test_nonstandard_browser_path_does_not_disappear(self):
        raw=b'\0'.join(p.encode() for p in [*SCRIPTS.values(),'prototypes/new_game/webgl_smoke.py'])+b'\0'
        with patch('scope.git',return_value=raw),self.assertRaisesRegex(ValueError,'Unsupported'):
            registered()
