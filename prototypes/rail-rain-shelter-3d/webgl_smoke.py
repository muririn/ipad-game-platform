from pathlib import Path
import sys
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parents[1]/'quality'/'browser-smoke'))
from chromedriver_fixture import eventually, rect, run_fixture
from base64 import b64decode
PROBE='''(() => {const p=WebGLRenderingContext.prototype,draw=p.drawArrays;window.rainDraws=0;Object.defineProperty(p,'drawArrays',{value:function(...args){const out=draw.apply(this,args);++window.rainDraws;return out;}});})()'''
def status(b):
    return b.js('return document.querySelector("#status").textContent')
def at(b,x,y,z):
    a,t,w,h=rect(b,'canvas')
    return (a+(1+(.8*x-.55*z)/3.8)*w/2,t+(1-(-.3*x-.44*z+.9*y)/2.9)*h/2)
def moved(b,kind,p):
    b.cdp('Input.dispatchTouchEvent',type=kind,touchPoints=[] if kind in ('touchEnd','touchCancel') else [{'x':round(p[0]),'y':round(p[1]),'id':1}])
def touch(b,p):
    moved(b,'touchStart',p);moved(b,'touchEnd',p)
def render_ok(b):
    return b.js('''const g=document.querySelector('canvas').getContext('webgl');return window.rainDraws>0&&g&&!g.isContextLost()&&g.getError()===g.NO_ERROR;''')
def screenshot(b):
    [e]=b.api('/elements',{'using':'css selector','value':'canvas'})
    png=b64decode(b.api(f'/element/{e["element-6066-11e4-a52e-4f735466cecf"]}/screenshot'),validate=True)
    assert png[:8]==b'\x89PNG\r\n\x1a\n' and len(png)>200
    return png
def trial(b,endpoint,width,height):
    b.cdp('Emulation.setDeviceMetricsOverride',width=width,height=height,deviceScaleFactor=1,mobile=True)
    b.cdp('Emulation.setTouchEmulationEnabled',enabled=True)
    b.cdp('Page.addScriptToEvaluateOnNewDocument',source=PROBE)
    b.api('/url',{'url':endpoint});eventually(lambda:render_ok(b))
    start=screenshot(b);assert '雨を避けよう' in status(b)
    bench=at(b,-.55,.42,-.7);window=at(b,.12,.71,-1.2)
    def swipe(end='touchEnd'):
        moved(b,'touchStart',window);moved(b,'touchMove',(window[0]+26,window[1]));moved(b,end,None)
    touch(b,bench);swipe();assert '雨を避けよう' in status(b)
    touch(b,at(b,-.55,0,.06));assert 'ベンチ' in status(b)
    touch(b,bench);eventually(lambda:'窓を右に押す' in status(b))
    from time import sleep
    sleep(.35);seated=screenshot(b);assert seated!=start
    swipe('touchCancel');assert '窓を右に押す' in status(b)
    swipe();eventually(lambda:'ユイ：' in status(b))
    assert screenshot(b) not in (start,seated) and render_ok(b)
    answer=status(b);swipe();assert status(b)==answer
    print(f'{width}x{height}: actual shelter, bench seat, window push and single dialogue',flush=True)
if __name__=='__main__':
    run_fixture(ROOT,('index.html','model.mjs','scene.mjs'),b'<canvas',((390,844),(820,390)),trial)
