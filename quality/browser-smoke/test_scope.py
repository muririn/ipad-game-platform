from unittest import TestCase
from unittest.mock import patch
import subprocess
from scope import changed, changed_with_base, select, SCRIPTS, registered, REGISTRY, load_registry, revision_registry
from pathlib import Path
import json
import tempfile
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

    def test_registry_optimization_only_additions_and_owned_paths(self):
        old=dict(SCRIPTS)
        scripts={**old,'new':'prototypes/new-game/webgl_smoke.py'}
        added=scripts['new']
        self.assertEqual(select([REGISTRY,added],scripts,old),('new',))
        self.assertEqual(select([REGISTRY,added,'prototypes/story-rpg/clock-3d/room.mjs'],scripts,old),('clock','new'))
        for paths,prior in [([REGISTRY],old),([REGISTRY,added],None),
                            ([REGISTRY,added,'README.md'],old),([REGISTRY,added,'quality/browser-smoke/scope.py'],old),
                            ([REGISTRY,added],dict(reversed(list(old.items())))),
                            ([REGISTRY,added],{**old,'clock':'prototypes/different/webgl_smoke.py'}),
                            ([REGISTRY,added],{**old,'gone':'prototypes/gone/webgl_smoke.py'})]:
            with self.subTest(paths=paths,prior=prior):
                self.assertEqual(select(paths,scripts,prior),tuple(scripts))
        self.assertEqual(select(None,scripts,old),tuple(scripts))

    def test_strict_registry_json(self):
        for raw in [b'{}',b'{',b'{"x":"prototypes/a/webgl_smoke.py","x":"prototypes/b/webgl_smoke.py"}',
                    b'{"x":"prototypes/a/webgl_smoke.py","y":"prototypes/a/webgl_smoke.py"}',
                    b'{"x":"prototypes/a/webgl_smoke.py","y":"prototypes/a/b/webgl_smoke.py"}',
                    b'{"x":"prototypes/new_game/webgl_smoke.py"}',b'{"x":null}']:
            with self.subTest(raw=raw),self.assertRaises(ValueError):
                load_registry(raw)

    def test_actual_git_registry_inventory_and_candidate_base(self):
        with tempfile.TemporaryDirectory() as d:
            def git(*args):
                return subprocess.check_output(['git','-C',d,*args], stderr=subprocess.DEVNULL)
            def put(path,value):
                f=Path(d)/path;f.parent.mkdir(parents=True,exist_ok=True);f.write_text(value)
            def commit():
                git('add','-A')
                git('-c','user.name=fixture','-c','user.email=fixture@example.invalid','commit','-m','fixture')
                return git('rev-parse','HEAD').decode().strip()
            git('init','-b','main')
            old={'old':'prototypes/old/webgl_smoke.py'}
            put(REGISTRY,json.dumps(old));put(old['old'],'# old')
            base=commit()
            current={**old,'new':'prototypes/new/webgl_smoke.py'}
            put(REGISTRY,json.dumps(current));put(current['new'],'# new')
            head=commit()
            with patch('scope.git',side_effect=git):
                self.assertEqual(revision_registry(base),old)
                self.assertEqual(revision_registry(head),current)
                actual=changed_with_base({'before':base,'after':head},'push','refs/heads/main',head)
                self.assertEqual(actual[0],base)
                self.assertEqual(select(actual[1],current,revision_registry(actual[0])),('new',))
                self.assertIsNone(changed_with_base({'before':'e'*40,'after':head},'push','refs/heads/main',head))
                git('checkout','--detach',base)
                git('-c','user.name=fixture','-c','user.email=fixture@example.invalid','merge','--no-ff','--no-edit',head)
                merge=git('rev-parse','HEAD').decode().strip()
                event={'number':7,'pull_request':{'base':{'ref':'main','sha':base},'head':{'sha':head}}}
                actual=changed_with_base(event,'pull_request','refs/pull/7/merge',merge)
                self.assertEqual(actual[0],base)
                self.assertEqual(select(actual[1],revision_registry(merge),revision_registry(base)),('new',))
                event['pull_request']['base']['sha']=head
                self.assertIsNone(changed_with_base(event,'pull_request','refs/pull/7/merge',merge))
                put('prototypes/extra/webgl_smoke.py','# extra')
                with self.assertRaises(ValueError): revision_registry(commit())
                (Path(d)/'prototypes/extra/webgl_smoke.py').unlink()
                (Path(d)/current['new']).unlink()
                (Path(d)/current['new']).symlink_to('../old/webgl_smoke.py')
                with self.assertRaises(ValueError): revision_registry(commit())
