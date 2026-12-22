"""Warehouse-specific scenario; browser transport is shared."""
from base64 import b64decode
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parents[2]/'quality'/'browser-smoke'))
from chromedriver_fixture import eventually, run_fixture
KEY = 'ipad-game.station3d.warehouse-247.v1'
SENTINEL = 'fixture:existing-story-save-do-not-change'
PROBE = '''(() => {
  const p = WebGLRenderingContext.prototype;
  const draw = p.drawArrays;
  window.warehouseDraws = 0;
  Object.defineProperty(p, 'drawArrays', {value:function(...args) {
    const result = draw.apply(this, args); ++window.warehouseDraws; return result;
  }});
})()'''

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
    run_fixture(ROOT, ('index.html','model.mjs','scene.mjs'), b'<canvas', ((390,844),(820,390)), trial)


if __name__ == '__main__':
    main()
