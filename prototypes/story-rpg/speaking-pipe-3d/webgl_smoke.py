"""Speaking-pipe-specific scenario; browser transport is shared."""
from base64 import b64decode
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parents[2]/'quality'/'browser-smoke'))
from chromedriver_fixture import eventually, run_fixture
KEY = 'ipad-game.station3d.speaking-pipe-431.v1'
SENTINEL = 'empty-seat-station3d:optional-ticket:v1'
PROBE = '''(() => {
  const p = WebGLRenderingContext.prototype;
  const draw = p.drawArrays;
  window.pipeDraws = 0;
  Object.defineProperty(p, 'drawArrays', {value:function(...args) {
    const result = draw.apply(this, args); ++window.pipeDraws; return result;
  }});
})()'''

def state(browser):
    return browser.js('return JSON.parse(localStorage.getItem(arguments[0]));', KEY)


def rect(browser, selector):
    return browser.js('const e=document.querySelector(arguments[0]);e.scrollIntoView({block:"center",inline:"center",behavior:"instant"}); const r=e.getBoundingClientRect(); return [r.left,r.top,r.width,r.height];', selector)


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
      const gl=canvas.getContext('webgl'); return window.pipeDraws>20 && !!gl && !gl.isContextLost() && gl.getError()===gl.NO_ERROR;''')


def live(b):
    return b.js('return document.querySelector("output").textContent')
def wheel(b):
    x,y,w,h=rect(b,'canvas');m=min(w,h)
    return round(x+(w+1.5*.866*.23*m)/2),round(y+(h-(.90*.9-1.5*.42)*.28*m)/2)
def fingers(b,kind,points):
    b.cdp('Input.dispatchTouchEvent',type=kind,touchPoints=[{'id':i,'x':x,'y':y} for i,x,y in points])
def rotate(b,delta):
    x,y=wheel(b)
    fingers(b,'touchStart',[(1,x,y)]);fingers(b,'touchMove',[(1,x+delta,y)]);fingers(b,'touchEnd',[])
def trial(b,endpoint,width,height):
    b.cdp('Emulation.setDeviceMetricsOverride',width=width,height=height,deviceScaleFactor=1,mobile=True)
    b.cdp('Emulation.setTouchEmulationEnabled',enabled=True,maxTouchPoints=2)
    b.cdp('Page.addScriptToEvaluateOnNewDocument',source=PROBE)
    b.api('/url',{'url':endpoint});eventually(lambda:rendered(b))
    b.js('localStorage.setItem(arguments[0],"1");window.calls=0;new MutationObserver(()=>{if(document.querySelector("output").textContent.startsWith("駅員「"))window.calls++;}).observe(document.querySelector("output"),{childList:true,subtree:true,characterData:true});',SENTINEL)
    before=canvas_png(b);rotate(b,55);assert state(b) is None
    walk(b,'1,0');walk(b,'1,0');assert (state(b)['x'],state(b)['z'])==(1,2)
    walk(b,'0,1');walk(b,'1,0',2);walk(b,'0,-1')
    assert (state(b)['x'],state(b)['z'])==(3,2) and canvas_png(b)!=before
    close=canvas_png(b);rotate(b,28);assert state(b)['detent']==1 and not state(b)['heard'] and '途切' in live(b)
    wrong=canvas_png(b);assert wrong!=close
    x,y=wheel(b)
    b.js(''' + "'window.pipeInput={primary:0,secondary:0,cancel:0};const c=document.querySelector("canvas");c.addEventListener("pointermove",e=>{if(e.isTrusted&&e.pointerType==="touch")window.pipeInput[e.isPrimary?"primary":"secondary"]++;});c.addEventListener("pointercancel",e=>{if(e.isTrusted)window.pipeInput.cancel++;});'" + ''')
    fingers(b,'touchStart',[(1,x,y)])
    fingers(b,'touchStart',[(1,x,y),(2,x-46,y+28)])
    fingers(b,'touchMove',[(1,x,y),(2,x+48,y+28)])
    eventually(lambda:b.js('return window.pipeInput.secondary>0'))
    assert state(b)['detent']==1 and not state(b)['heard'] and '届きそう' not in live(b)
    fingers(b,'touchMove',[(1,x+28,y),(2,x+48,y+28)])
    eventually(lambda: '届きそう' in live(b))
    assert b.js('return window.pipeInput.primary>0') and not state(b)['heard']
    fingers(b,'touchCancel',[]);eventually(lambda:b.js('return window.pipeInput.cancel>0'))
    assert state(b)['detent']==1 and not state(b)['heard']
    rotate(b,28);eventually(lambda:b.js('return window.calls===1'))
    assert state(b)['detent']==2 and state(b)['heard'] and '駅員' in live(b)
    assert canvas_png(b) not in (wrong,close) and rendered(b)
    rotate(b,-28);rotate(b,28);assert b.js('return window.calls')==1
    b.api('/refresh',{});eventually(lambda:rendered(b))
    assert state(b)['detent']==2 and state(b)['heard'] and '駅員' not in live(b)
    assert b.js('return localStorage.getItem(arguments[0])',SENTINEL)=='1'
    print(f'{width}x{height}: actual pipe WebGL, drag detents, cancellation and first reply',flush=True)
if __name__=='__main__':
    run_fixture(ROOT,('index.html','scene.mjs','model.mjs'),b'<canvas',((390,844),(820,615)),trial)
