"""Build an immutable-in-use, local-only frontend probe input for upload-artifact."""
import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import tempfile

MAX_BYTES = 16 * 1024 * 1024
MANIFEST = 'artifact-manifest.json'
FIXED = {'index.html', 'manifest.webmanifest', 'sw.js', 'icon-180.png', 'icon-192.png', 'icon-512.png'}
ASSET = re.compile(r'index-[A-Za-z0-9_-]{8,64}\.(js|css)\Z')

@contextmanager
def opened(name, flags, directory=None):
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | flags, dir_fd=directory)
    try:
        yield fd
    finally:
        os.close(fd)

def names(fd, maximum):
    with os.scandir(fd) as it:
        found = []
        for item in it:
            found.append(item.name)
            if len(found) > maximum:
                raise ValueError('excess directory entries')
        return sorted(found)

def copy_one(src, name, target, remain):
    with opened(name, 0, src) as fd:
        initial = os.fstat(fd)
        if not stat.S_ISREG(initial.st_mode) or initial.st_nlink != 1 or not 0 < initial.st_size <= remain:
            raise ValueError('source must be a bounded single-link regular file')
        remaining = initial.st_size
        digest = hashlib.sha256()
        with target.open('xb') as out:
            while remaining:
                chunk = os.read(fd, min(remaining, 65536))
                if not chunk:
                    raise ValueError('source shrank')
                out.write(chunk)
                digest.update(chunk)
                remaining -= len(chunk)
        final = os.fstat(fd)
        if os.read(fd, 1) or (initial.st_size, initial.st_mtime_ns, initial.st_ctime_ns) != (final.st_size, final.st_mtime_ns, final.st_ctime_ns):
            raise ValueError('source changed')
        return initial.st_size, digest.hexdigest()

def stage(source, runner_temp, revision):
    if not re.fullmatch('[0-9a-f]{40}', revision):
        raise ValueError('invalid revision')
    source, runner_temp = map(Path, (source, runner_temp))
    if any(p.absolute() != p.resolve(strict=True) for p in (source, runner_temp)):
        raise ValueError('path aliases or symlinks forbidden')
    if runner_temp == source or source in runner_temp.parents:
        raise ValueError('stage must be separate from distribution')
    out = Path(tempfile.mkdtemp(prefix='ipad-frontend-probe-', dir=runner_temp))
    try:
        data = []
        remaining = MAX_BYTES - 8192
        def copy(fd, name, relative):
            nonlocal remaining
            size, digest = copy_one(fd, name, out / relative, remaining)
            remaining -= size
            data.append({'path': relative, 'bytes': size, 'sha256': digest})
        with opened(source, os.O_DIRECTORY) as dist:
            if set(names(dist, 7)) != FIXED | {'assets'}:
                raise ValueError('unexpected root path')
            for name in sorted(FIXED):
                copy(dist, name, name)
            with opened('assets', os.O_DIRECTORY, dist) as fd:
                assets = names(fd, 2)
                extensions = {m[1] for name in assets if (m := ASSET.fullmatch(name))}
                if len(assets) != 2 or extensions != {'js','css'}:
                    raise ValueError('unexpected asset path')
                (out/'assets').mkdir()
                for name in assets:
                    copy(fd, name, 'assets/'+name)
        data.sort(key=lambda e:e['path'])
        manifest = json.dumps({'schema':'ipad-static-pwa-v1', 'revision':revision, 'assurance':'static-artifact-only', 'files':data}, indent=2)+'\n'
        (out/MANIFEST).write_text(manifest, encoding='ascii')
        return out
    except BaseException:
        shutil.rmtree(out)
        raise

if __name__ == '__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('source', type=Path)
    p.add_argument('runner_temp', type=Path)
    p.add_argument('revision')
    a=p.parse_args()
    print(stage(a.source.absolute(), a.runner_temp.absolute(), a.revision))
