"""Mandatory browser acceptance for the actual checked-out candidate."""
import json
import os
import re
import subprocess
from pathlib import Path

SHARED = {
    '.github/workflows/verify.yml',
    '.github/workflows/verify-warehouse-webgl.yml',
    '.github/workflows/verify-clock-webgl.yml',
}
SHA = re.compile(r'[0-9a-f]{40}')
SMOKE = re.compile(r'prototypes/(?:[a-z0-9-]+/)+(?:webgl_smoke|web_smoke)\.py')


REGISTRY = 'quality/browser-smoke/registry.json'
REGISTRY_KEY = re.compile(r'[a-z][a-z0-9_]{0,47}')
REGULAR = {b'100644', b'100755'}


def no_duplicates(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('Duplicate browser registry key')
        result[key] = value
    return result


def load_registry(raw):
    if not 0 < len(raw) <= 32768:
        raise ValueError('Invalid browser registry size')
    values = json.loads(raw.decode('utf-8'), object_pairs_hook=no_duplicates)
    if (not isinstance(values, dict) or not 1 <= len(values) <= 100 or
        any(not REGISTRY_KEY.fullmatch(k) or not isinstance(v, str) or not SMOKE.fullmatch(v)
            for k, v in values.items()) or len(set(values.values())) != len(values)):
        raise ValueError('Invalid browser registry')
    dirs = [Path(v).parent.parts for v in values.values()]
    if any(a[:len(b)] == b for i, a in enumerate(dirs) for j, b in enumerate(dirs) if i != j):
        raise ValueError('Overlapping browser target roots')
    return values


def working_registry():
    path = Path(__file__).with_name('registry.json')
    if not path.is_file() or path.is_symlink() or any(p.is_symlink() for p in path.parents):
        raise ValueError('Browser registry must be a regular file')
    if path.stat().st_size > 32768:
        raise ValueError('Invalid browser registry size')
    return load_registry(path.read_bytes())


SCRIPTS = working_registry()


def select(paths, scripts=SCRIPTS, old=None):
    if paths is None or any(p in SHARED or (p.startswith('quality/browser-smoke/') and p != REGISTRY) for p in paths):
        return tuple(scripts)
    roots = {n: str(Path(script).parent) + '/' for n, script in scripts.items()}
    touched = {n for n, root in roots.items() if any(p.startswith(root) for p in paths)}
    if REGISTRY not in paths:
        return tuple(n for n in scripts if n in touched)
    if old is None or not set(old) < set(scripts) or tuple((n, v) for n, v in scripts.items() if n in old) != tuple(old.items()):
        return tuple(scripts)
    added = set(scripts) - set(old)
    if (not all(scripts[n] in paths for n in added) or
        any(p != REGISTRY and not p.startswith(tuple(roots.values())) for p in paths)):
        return tuple(scripts)
    return tuple(n for n in scripts if n in touched or n in added)


def git(*args):
    return subprocess.check_output(['git', *args], stderr=subprocess.DEVNULL)


def parse_paths(raw):
    if not raw:
        return []
    if not raw.endswith(b'\0'):
        return None
    values = raw[:-1].decode('utf-8').split('\0')
    return values if all(values) else None


def tree_entries(revision, *paths):
    entries = parse_paths(git('ls-tree', '-r', '-z', revision, '--', *paths))
    if entries is None:
        raise ValueError('Invalid tree entries')
    result = {}
    for row in entries:
        header, path = row.split('\t', 1)
        mode, kind, oid = header.split(' ')
        if path in result or not SHA.fullmatch(oid):
            raise ValueError('Invalid tree row')
        result[path] = (mode.encode('ascii'), kind, oid)
    return result


def revision_registry(revision):
    entry = tree_entries(revision, REGISTRY).get(REGISTRY)
    if not entry or entry[0] not in REGULAR or entry[1] != 'blob':
        raise ValueError('No valid registry at revision')
    raw = git('cat-file', 'blob', entry[2])
    scripts = load_registry(raw)
    inventory = {p: m for p, m in tree_entries(revision, 'prototypes').items()
                 if Path(p).name in {'webgl_smoke.py', 'web_smoke.py'}}
    if set(inventory) != set(scripts.values()) or any(m[0] not in REGULAR or m[1] != 'blob' for m in inventory.values()):
        raise ValueError('Invalid committed browser inventory')
    return scripts


def changed_with_base(event, kind, ref, head):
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
        paths = parse_paths(git('diff', '--no-ext-diff', '--no-renames', '--name-only', '-z', parents[0], head, '--'))
        return None if paths is None else (parents[0], paths)
    except (subprocess.CalledProcessError, UnicodeError, KeyError, TypeError, AttributeError):
        return None


def changed(event, kind, ref, head):
    result = changed_with_base(event, kind, ref, head)
    return None if result is None else result[1]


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
    scripts = revision_registry(head)
    if tuple(scripts.items()) != tuple(SCRIPTS.items()):
        raise ValueError('Browser registry worktree differs from candidate')
    registered(scripts)
    try:
        event = json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text(encoding='utf8'))
    except (OSError, ValueError, KeyError):
        event = {}
    scope = changed_with_base(event, os.environ.get('GITHUB_EVENT_NAME'), os.environ.get('GITHUB_REF'), head)
    base, paths = (None, None) if scope is None else scope
    old = None
    if paths is not None and REGISTRY in paths:
        try:
            old = revision_registry(base)
        except (ValueError, UnicodeError, subprocess.CalledProcessError):
            pass
    selected = select(paths, scripts, old)
    print(f'Browser scope {"unknown" if paths is None else "verified"}: {", ".join(selected) or "none"}', flush=True)
    for target in selected:
        print(f'Running required Chrome smoke: {target}', flush=True)
        subprocess.run(['python3','-B',scripts[target]], check=True)
        print(f'Required Chrome smoke passed: {target}', flush=True)


if __name__ == '__main__':
    main()
