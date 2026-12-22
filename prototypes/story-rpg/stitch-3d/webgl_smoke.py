"""Stitch-specific scenario; browser transport is shared."""
from base64 import b64decode
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parents[2]/'quality'/'browser-smoke'))
from chromedriver_fixture import eventually, run_fixture
KEY = 'ipad-game.station3d.stitch-418.v1'
SENTINEL = 'empty-seat-station3d:optional-ticket:v1'
PROBE = '''(() => {
  const p = WebGLRenderingContext.prototype;
  const draw = p.drawArrays;
  window.stitchDraws = 0;
  Object.defineProperty(p, 'drawArrays', {value:function(...args) {
    const result = draw.apply(this, args); ++window.stitchDraws; return result;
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
      const gl=canvas.getContext('webgl'); return window.stitchDraws>20 && !!gl && !gl.isContextLost() && gl.getError()===gl.NO_ERROR;''')


HOLES=((-0.50,-0.66),(0.50,-0.66),(-0.50,0),(0.50,0),(-0.50,0.66),(0.50,0.66))
def point(b,x,y,z,close=False):
    left,top,w,h=rect(b,'canvas');u,v=x-2.5,z-2
    sx,sy=(.65,.77) if close else (.23,.28)
    return [round(left+(w+(u-v)*.866*sx*min(w,h))/2),round(top+(h-(y*.9-(u+v)*.42)*sy*min(w,h))/2)]
def eye(b,i):
    x,z=HOLES[i];return point(b,2.5+x,.61,2+z,True)
def drag(b,points):
    a=[{'type':'pointerMove','duration':0,'x':points[0][0],'y':points[0][1],'origin':'viewport'},{'type':'pointerDown','button':0}]
    for x,y in points[1:]:
        a.append({'type':'pointerMove','duration':0,'x':x,'y':y,'origin':'viewport'})
        a.append({'type':'pause','duration':45})
    a.append({'type':'pointerUp','button':0})
    b.api('/actions',{'actions':[{'type':'pointer','id':'sew','parameters':{'pointerType':'touch'},'actions':a}]})
def touches(b,kind,points):
    b.cdp('Input.dispatchTouchEvent',type=kind,touchPoints=[{'x':x,'y':y,'id':i} for i,(x,y) in points])
def trial(b,endpoint,width,height):
    b.cdp('Emulation.setDeviceMetricsOverride',width=width,height=height,deviceScaleFactor=1,mobile=True)
    b.cdp('Emulation.setTouchEmulationEnabled',enabled=True)
    b.cdp('Page.addScriptToEvaluateOnNewDocument',source=PROBE)
    b.api('/url',{'url':endpoint});eventually(lambda:rendered(b))
    b.js('localStorage.setItem(arguments[0],"1")',SENTINEL)
    b.touch(*point(b,1,.70,1));assert state(b) is None
    walk(b,'0,-1');b.touch(*point(b,1,.70,1));assert state(b)['phase']=='held'
    walk(b,'0,1');walk(b,'1,0',3);b.touch(*point(b,4,.57,2));assert state(b)['phase']=='table'
    before=canvas_png(b)
    first,second,skip=eye(b,0),eye(b,1),eye(b,2)
    touches(b,'touchStart',[(1,first)])
    assert state(b)['count']==1
    touches(b,'touchStart',[(1,first),(2,skip)])
    touches(b,'touchMove',[(1,first),(2,second)])
    assert state(b)['count']==1
    b.js('window.dispatchEvent(new Event("blur"));')
    touches(b,'touchMove',[(1,second),(2,skip)])
    assert state(b)['count']==1
    b.js('document.querySelector("canvas").addEventListener("pointercancel",()=>window.touchCancels=1,{once:true});')
    touches(b,'touchCancel',[])
    eventually(lambda: b.js('return window.touchCancels===1'))
    assert state(b)['count']==1
    drag(b,[eye(b,0),eye(b,2)]);assert state(b)['count']==1
    drag(b,[eye(b,0),eye(b,1),eye(b,2)]);assert state(b)['count']==3
    mid=canvas_png(b);assert mid!=before
    b.api('/refresh',{});eventually(lambda:rendered(b));assert state(b)['count']==3
    assert canvas_png(b)==mid
    drag(b,[eye(b,2),eye(b,3),eye(b,4),eye(b,5)]);done=state(b);assert done['count']==6
    assert canvas_png(b) not in (before,mid) and rendered(b)
    assert 'ユイ' in b.js('return document.querySelector("output").textContent')
    b.api('/refresh',{});eventually(lambda:rendered(b))
    drag(b,[eye(b,5),eye(b,0)]);assert state(b)==done
    assert b.js('return localStorage.getItem(arguments[0])',SENTINEL)=='1'
    print(f'{width}x{height}: actual repair WebGL, touch stitch, skip, reload and completion',flush=True)
if __name__=='__main__':
    run_fixture(ROOT,('index.html','scene.mjs','model.mjs'),b'<canvas',((390,844),(820,390)),trial)
