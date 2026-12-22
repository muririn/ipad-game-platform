"""Loopback-only browser smoke for trusted synthetic game fixtures."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
from pathlib import Path
import shutil
import socket
import subprocess
from threading import Thread
from time import monotonic, sleep
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

HTTP = build_opener(ProxyHandler({}))

class Static(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        if self.path not in self.allowed_paths:
            self.send_error(404)
            return
        if self.path == '/favicon.ico':
            self.send_response(204)
            self.end_headers()
            return
        super().do_GET()

    def do_HEAD(self):
        self.send_error(405)

    def end_headers(self):
        self.send_header('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:")
        super().end_headers()


def eventually(fn, budget=12):
    deadline = monotonic() + budget
    last = None
    while monotonic() < deadline:
        try:
            if (value := fn()):
                return value
        except (OSError, ValueError, KeyError, RuntimeError) as err:
            last = err
        sleep(.15)
    raise AssertionError('wait for runner/browser state expired') from last


class Browser:
    def __init__(self, driver, chrome, port):
        self.base = f'http://127.0.0.1:{port}'
        self.proc = subprocess.Popen([driver, f'--port={port}'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.session = None
        try:
            eventually(lambda: self.raw('/status')['ready'])
            self.session = self.raw('/session', {'capabilities': {'alwaysMatch': {'browserName': 'chrome', 'goog:chromeOptions': {'binary': chrome, 'args': [
                '--headless', '--use-gl=angle', '--use-angle=swiftshader', '--disable-background-networking',
                '--disable-component-update', '--no-first-run',
                '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
            ]}}}})['sessionId']
        except BaseException:
            self.close()
            raise

    def raw(self, path, payload=None, method=None):
        body = None if payload is None else json.dumps(payload).encode()
        req = Request(self.base + path, data=body, method=method, headers={'Content-Type': 'application/json'})
        try:
            with HTTP.open(req, timeout=15) as response:
                return json.load(response)['value']
        except HTTPError as error:
            # Only fixed categories and network error tokens. No raw URL, stack, or session ID.
            try:
                value = json.loads(error.read(32768)).get('value', {})
                category = value.get('error', '')
                if category not in {'unknown error','invalid argument','session not created','timeout','no such window','javascript error','element click intercepted'}:
                    category = 'other error'
                detail = value.get('message', '')
                net = re.search(r'net::ERR_[A-Z_]+', detail)
                reason = net.group(0) if net else ('tab crashed' if 'tab crashed' in detail else 'unclassified')
            except (ValueError, AttributeError, TypeError):
                category, reason = 'invalid response', 'unclassified'
            raise RuntimeError(f'WebDriver HTTP {error.code}: {category} ({reason})') from None

    def api(self, path, payload=None, method=None):
        return self.raw(f'/session/{self.session}' + path, payload, method)

    def js(self, script, *args):
        return self.api('/execute/sync', {'script': script, 'args': args})

    def cdp(self, name, **params):
        return self.api('/goog/cdp/execute', {'cmd': name, 'params': params})

    def touch(self, x, y):
        self.api('/actions', {'actions': [{'type':'pointer','id':'touch1','parameters':{'pointerType':'touch'},'actions':[
            {'type':'pointerMove','duration':0,'x':round(x),'y':round(y),'origin':'viewport'},
            {'type':'pointerDown','button':0}, {'type':'pause','duration':80}, {'type':'pointerUp','button':0},
        ]}]})

    def close(self):
        try:
            if self.session:
                self.api('', method='DELETE')
        except (OSError, RuntimeError):
            pass
        finally:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait()


def next_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


def fixture_paths(root, files):
    root = Path(root).resolve(strict=True)
    if 'index.html' not in files or not root.is_dir():
        raise ValueError('invalid smoke fixture')
    allowed = {'/', '/favicon.ico'}
    for name in files:
        if not isinstance(name, str) or not re.fullmatch(r'[a-z0-9][a-z0-9._-]*', name):
            raise ValueError('invalid fixture file name')
        source = root / name
        if not source.is_file() or source.is_symlink():
            raise ValueError('fixture file must be regular and inside fixture')
        allowed.add('/' + name)
    return root, frozenset(allowed)


def fixture_handler(root, files):
    root, allowed = fixture_paths(root, files)
    class Fixture(Static):
        allowed_paths = allowed
    return partial(Fixture, directory=str(root))


def rect(browser, selector):
    return browser.js('const e=document.querySelector(arguments[0]);e.scrollIntoView({block:"center",inline:"center",behavior:"instant"});const r=e.getBoundingClientRect();return [r.left,r.top,r.width,r.height];', selector)


def version_line(exe):
    args = [exe, '--version']
    try:
        line = subprocess.check_output(args, text=True, timeout=5).strip()
    except subprocess.TimeoutExpired:
        print(f'{Path(exe).name} version probe timed out; retrying once', flush=True)
        line = subprocess.check_output(args, text=True, timeout=15).strip()
    if not line:
        raise ValueError('Browser version probe returned no version')
    return line


def run_fixture(root, files, marker, viewports, scenario):
    if not isinstance(marker, bytes) or not marker:
        raise ValueError('invalid fixture marker')
    handler = fixture_handler(root, files)
    chrome=shutil.which('google-chrome') or shutil.which('google-chrome-stable')
    driver=shutil.which('chromedriver')
    if not driver and os.environ.get('CHROMEWEBDRIVER'):
        driver=str(Path(os.environ['CHROMEWEBDRIVER'])/'chromedriver')
    assert chrome and driver and Path(driver).is_file(), 'preinstalled browser/driver required'
    for exe in (chrome,driver):
        print(version_line(exe),flush=True)
    with ThreadingHTTPServer(('127.0.0.1',0),handler) as server:
        thread=Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            endpoint=f'http://127.0.0.1:{server.server_port}/'
            with HTTP.open(endpoint,timeout=3) as response:
                assert response.status==200 and marker in response.read(65536), 'local fixture unavailable'
            for width,height in viewports:
                browser=Browser(driver,chrome,next_port())
                try:
                    scenario(browser,endpoint,width,height)
                finally:
                    browser.close()
        finally:
            server.shutdown()
            thread.join(timeout=3)
