"""Mandatory browser acceptance for the actual checked-out candidate."""
import json
import os
import re
import subprocess
from pathlib import Path

SCRIPTS = {
    'warehouse': 'prototypes/story-rpg/warehouse-3d/webgl_smoke.py',
    'clock': 'prototypes/story-rpg/clock-3d/webgl_smoke.py',
    'balance': 'prototypes/story-rpg/balance-3d/webgl_smoke.py',
    'station_cover': 'prototypes/station-cartridge-art/web_smoke.py',
    'star_factory': 'prototypes/star-factory-3d/webgl_smoke.py',
    'firefly': 'prototypes/firefly-3d/webgl_smoke.py',
}
SHARED = {
    '.github/workflows/verify.yml',
    '.github/workflows/verify-warehouse-webgl.yml',
    '.github/workflows/verify-clock-webgl.yml',
}
SHA = re.compile(r'[0-9a-f]{40}')
SMOKE = re.compile(r'prototypes/(?:[a-z0-9-]+/)+(?:webgl_smoke|web_smoke)\.py')


def select(paths, scripts=SCRIPTS):
    if paths is None or any(p in SHARED or p.startswith('quality/browser-smoke/') for p in paths):
        return tuple(scripts)
    return tuple(n for n, script in scripts.items()
                 if any(p.startswith(str(Path(script).parent) + '/') for p in paths))


def git(*args):
    return subprocess.check_output(['git', *args], stderr=subprocess.DEVNULL)


def parse_paths(raw):
    if not raw:
        return []
    if not raw.endswith(b'\0'):
        return None
    values = raw[:-1].decode('utf-8').split('\0')
    return values if all(values) else None


def changed(event, kind, ref, head):
    try:
        tree = git('rev-parse', '--verify', 'HEAD^{tree}').strip().decode('ascii')
        headers = git('cat-file', 'commit', head).split(b'\n\n', 1)[0].splitlines()
        if not headers or headers[0] != f'tree {tree}'.encode('ascii'):
            return None
        parents = [line[7:].decode('ascii') for line in headers if line.startswith(b'parent ')]
        if not parents or not all(SHA.fullmatch(p) and int(p,16) for p in parents):
            return None
        if kind == 'pull_request':
            pr = event['pull_request']
            if (type(event['number']) is not int or ref != f"refs/pull/{event['number']}/merge" or
                pr['base']['ref'] != 'main' or parents != [pr['base']['sha'], pr['head']['sha']]):
                return None
        elif kind == 'push':
            if ref != 'refs/heads/main' or event['before'] != parents[0] or event['after'] != head:
                return None
        else:
            return None
        return parse_paths(git('diff', '--no-ext-diff', '--no-renames', '--name-only', '-z', parents[0], head, '--'))
    except (subprocess.CalledProcessError, UnicodeError, KeyError, TypeError, AttributeError):
        return None


def registered(scripts=SCRIPTS):
    # A new prototype's acceptance script cannot silently evade the parent gate.
    paths = parse_paths(git('ls-files','-z','--','prototypes'))
    if paths is None:
        raise ValueError('Invalid tracked prototype inventory')
    found = {p for p in paths if Path(p).name in {'webgl_smoke.py','web_smoke.py'}}
    if any(not SMOKE.fullmatch(p) for p in found):
        raise ValueError('Unsupported browser smoke path')
    named = set(scripts.values())
    if found != named or len(named) != len(scripts):
        raise ValueError('Browser smoke registration differs from the tracked inventory')
    for path in named:
        file = Path(path)
        if not file.is_file() or file.is_symlink() or any(p.is_symlink() for p in file.parents):
            raise ValueError('Browser smoke path must be a regular tracked file')


def main():
    head = git('rev-parse', 'HEAD').strip().decode('ascii')
    if head != os.environ.get('GITHUB_SHA') or not SHA.fullmatch(head) or not int(head, 16):
        raise SystemExit('Browser test checkout does not match the CI candidate')
    registered()
    try:
        event = json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text(encoding='utf8'))
    except (OSError, ValueError, KeyError):
        event = {}
    paths = changed(event, os.environ.get('GITHUB_EVENT_NAME'), os.environ.get('GITHUB_REF'), head)
    selected = select(paths)
    print(f'Browser scope {"unknown" if paths is None else "verified"}: {", ".join(selected) or "none"}', flush=True)
    for target in selected:
        print(f'Running required Chrome smoke: {target}', flush=True)
        subprocess.run(['python3','-B',SCRIPTS[target]], check=True)
        print(f'Required Chrome smoke passed: {target}', flush=True)


if __name__ == '__main__':
    main()
