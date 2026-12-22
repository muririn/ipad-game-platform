"""ChromeDriver smoke on the hosted standard Linux image: no external page, uploads or secrets."""
from base64 import b64decode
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

ROOT = Path(__file__).resolve().parent
KEY = 'ipad-game.station3d.warehouse-247.v1'
SENTINEL = 'fixture:existing-story-save-do-not-change'
HTTP = build_opener(ProxyHandler({}))
PROBE = '''(() => {
  const p = WebGLRenderingContext.prototype;
  const draw = p.drawArrays;
  window.warehouseDraws = 0;
  Object.defineProperty(p, 'drawArrays', {value:function(...args) {
    const result = draw.apply(this, args); ++window.warehouseDraws; return result;
  }});
})()'''

class Static(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        if self.path not in {'/', '/index.html', '/scene.mjs', '/model.mjs', '/favicon.ico'}:
            self.send_error(404)
            return
        if self.path == '/favicon.ico':
            self.send_response(204)
            self.end_headers()
            return
        super().do_GET()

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
        except OSError:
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


def state(browser):
    return browser.js('return JSON.parse(localStorage.getItem(arguments[0]));', KEY)


def rect(browser, selector):
    return browser.js('const e=document.querySelector(arguments[0]);e.scrollIntoView({block:"center",inline:"center",behavior:"instant"}); const r=e.getBoundingClientRect(); return [r.left,r.top,r.width,r.height];', selector)


def hit(browser, x, z, shelf):
    left, top, w, h = rect(browser, 'canvas')
    u, v = x - 2.5, z - 2 + (.29 if shelf else .33)
    y = .68 if shelf else .64
    px = left + (w + (u-v)*.866*.23*min(w,h)) / 2
    py = top + (h - (y*.9-(u+v)*.42)*.28*min(w,h)) / 2
    browser.touch(px, py)


def walk(browser, step, count=1):
    for _ in range(count):
        x, y, w, h = rect(browser, 'button[data-d="'+step+'"]')
        browser.touch(x+w/2, y+h/2)


def canvas_png(browser):
    [element] = browser.api('/elements', {'using':'css selector','value':'canvas'})
    element_id = element['element-6066-11e4-a52e-4f735466cecf']
    png = b64decode(browser.api(f'/element/{element_id}/screenshot'), validate=True)
    assert png[:8] == b'\x89PNG\r\n\x1a\n' and len(png)>200
    return png


def rendered(browser):
    return browser.js('''const canvas=document.querySelector('canvas');
      const gl=canvas.getContext('webgl'); return window.warehouseDraws>20 && !!gl && !gl.isContextLost() && gl.getError()===gl.NO_ERROR;''')


def trial(browser, endpoint, width, height):
    browser.cdp('Emulation.setDeviceMetricsOverride', width=width, height=height, deviceScaleFactor=1, mobile=True)
    browser.cdp('Emulation.setTouchEmulationEnabled', enabled=True)
    browser.cdp('Page.addScriptToEvaluateOnNewDocument', source=PROBE)
    browser.api('/url', {'url': endpoint})
    eventually(lambda: rendered(browser))
    start = canvas_png(browser)
    browser.js('localStorage.setItem(arguments[0],"preserve")', SENTINEL)
    walk(browser, '0,-1')
    assert (state(browser)['x'],state(browser)['z']) == (0,1)
    hit(browser, 1, 1, False)
    assert state(browser)['held'] == 'tagA'
    held = canvas_png(browser)
    assert held != start
    walk(browser, '0,1'); walk(browser, '1,0', 3); walk(browser, '0,1')
    assert (state(browser)['x'],state(browser)['z']) == (3,3)
    before = state(browser)
    hit(browser, 4, 3, True)
    assert state(browser) == before
    assert '失われません' in browser.js('return document.querySelector("output").textContent')
    browser.api('/refresh', {})
    eventually(lambda: rendered(browser))
    assert state(browser) == before
    walk(browser, '0,-1', 2); hit(browser, 4, 1, True)
    assert state(browser)['placed'] == ['tagA'] and state(browser)['held'] is None
    walk(browser, '0,1'); walk(browser, '-1,0', 2); hit(browser, 1, 3, False)
    assert state(browser)['held'] == 'tagB'
    walk(browser, '1,0', 2); walk(browser, '0,1'); hit(browser, 4, 3, True)
    assert state(browser)['placed'] == ['tagA','tagB'] and state(browser)['held'] is None
    assert canvas_png(browser) not in (start,held)
    assert rendered(browser)
    browser.api('/refresh', {})
    eventually(lambda: rendered(browser))
    assert state(browser)['placed'] == ['tagA','tagB']
    assert browser.js('return localStorage.getItem(arguments[0]);', SENTINEL) == 'preserve'
    print(f'{width}x{height}: actual WebGL drawing, touch, wrong/correct shelves and reload passed', flush=True)


def main():
    chrome = shutil.which('google-chrome') or shutil.which('google-chrome-stable')
    driver = shutil.which('chromedriver')
    if not driver and os.environ.get('CHROMEWEBDRIVER'):
        driver = str(Path(os.environ['CHROMEWEBDRIVER']) / 'chromedriver')
    assert chrome and driver and Path(driver).is_file(), 'preinstalled browser/driver required'
    for exe in (chrome, driver):
        print(subprocess.check_output([exe,'--version'], text=True).strip(), flush=True)
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Static, directory=str(ROOT))) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            endpoint=f'http://127.0.0.1:{server.server_port}/'
            with HTTP.open(endpoint, timeout=3) as response:
                assert response.status == 200 and b'<canvas' in response.read(65536), 'local fixture unavailable'
            for width,height in ((390,844),(820,390)):
                browser = Browser(driver,chrome,next_port())
                try:
                    trial(browser,endpoint,width,height)
                finally:
                    browser.close()
        finally:
            server.shutdown()
            thread.join(timeout=3)


if __name__ == '__main__':
    main()
