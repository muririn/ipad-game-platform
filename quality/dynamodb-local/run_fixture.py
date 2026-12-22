"""Run only the pinned DynamoDB Local engine on an isolated Linux test computer."""
import hashlib
import os
from pathlib import Path
import re
import shutil
import signal
import socket
import subprocess
import sys
import tarfile
import tempfile
import time

DIGEST = '55b425a9a42cfc728436eaf0e4ae64d688b64d177c99c4f4c4d7e3dbb3ac6c09'
REPO = Path(__file__).resolve().parents[2]
SPEC = 'server/runtime/ranking-dynamodb-local.node-spec.mjs'

def verified_extract(source, root):
    packed = root / 'dynamodb-local.tgz'
    digest = hashlib.sha256()
    with source.open('rb') as incoming, packed.open('xb') as out:
        count = 0
        while block := incoming.read(1024 * 1024):
            count += len(block)
            if count > 64 * 1024 * 1024:
                raise ValueError('Archive exceeds the pinned distribution size limit')
            digest.update(block)
            out.write(block)
    if digest.hexdigest() != DIGEST:
        raise ValueError('Official DynamoDB Local archive digest does not match the pinned distribution')
    dest = root / 'engine'
    dest.mkdir()
    with tarfile.open(packed, 'r:gz') as archive:
        members = archive.getmembers()
        if any(not (m.isfile() or m.isdir()) for m in members):
            raise ValueError('Unexpected archive member type')
        archive.extractall(dest, members, filter='data')
    return dest

def dial_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]

def owned_listener(pid, port):
    proc = Path('/proc') / str(pid)
    try:
        inodes = {m.group(1) for fd in (proc / 'fd').iterdir()
                  if (m := re.fullmatch(r'socket:\[(\d+)\]', os.readlink(fd)))}
        return any(row[3] == '0A' and int(row[1].rsplit(':', 1)[1], 16) == port
                   and row[9] in inodes
                   for file in ('tcp', 'tcp6') if (proc/'net'/file).exists()
                   for line in (proc/'net'/file).read_text().splitlines()[1:]
                   if len(row := line.split()) >= 10)
    except (FileNotFoundError, PermissionError, ProcessLookupError):
        return False

def main():
    if len(sys.argv) != 2 or sys.platform != 'linux' or not Path(sys.argv[1]).is_absolute():
        raise SystemExit('Use an approved isolated Linux runner and pass the absolute path of the pinned archive')
    java = shutil.which('java'); node = shutil.which('node')
    if not java or not node:
        raise SystemExit('Existing Java and Node required; dependencies are not installed by this launcher')
    with tempfile.TemporaryDirectory(prefix='ranking-locally-') as temporary:
        root = Path(temporary)
        dest = verified_extract(Path(sys.argv[1]), root)
        home = root/'home'; home.mkdir()
        env = {'PATH': '/usr/bin:/bin', 'HOME': str(home), 'TMPDIR': str(root), 'AWS_EC2_METADATA_DISABLED': 'true'}
        boot = [java, f'-Djava.library.path={dest / "DynamoDBLocal_lib"}', '-jar', str(dest / 'DynamoDBLocal.jar')]
        version = subprocess.check_output([*boot, '-version'], cwd=dest, env=env, text=True, timeout=20)
        if version.strip() != '1.25.1':
            raise SystemExit('Unexpected DynamoDB Local binary version')
        port = dial_port()
        with (root/'engine.log').open('wb') as log:
            child = subprocess.Popen([*boot,'-inMemory','-sharedDb','-disableTelemetry','-port',str(port)], cwd=dest, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT)
            try:
                deadline = time.monotonic() + 18
                while not owned_listener(child.pid, port):
                    if child.poll() is not None or time.monotonic() >= deadline:
                        raise SystemExit('The launched DynamoDB Local process never owned the fixture port')
                    time.sleep(0.15)
                result = subprocess.run([node,'--test',SPEC], cwd=REPO, env={**env, 'DDB_LOCAL_PORT': str(port)}, timeout=45)
                return result.returncode
            finally:
                if child.poll() is None:
                    child.terminate()
                    try: child.wait(timeout=4)
                    except subprocess.TimeoutExpired:
                        child.kill(); child.wait(timeout=4)

def terminate(_sig, _frame):
    raise SystemExit(143)

if __name__ == '__main__':
    signal.signal(signal.SIGTERM, terminate)
    raise SystemExit(main())
