from pathlib import Path
import sys
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parents[1]/'quality'/'browser-smoke'))
from chromedriver_fixture import eventually, rect, run_fixture
from base64 import b64decode
PROBE='''(() => {const p=WebGLRenderingContext.prototype,draw=p.drawArrays;window.starDraws=0;Object.defineProperty(p,'drawArrays',{value:function(...args){const out=draw.apply(this,args);++window.starDraws;return out;}});})()'''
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
    return b.js('''const g=document.querySelector('canvas').getContext('webgl');return window.starDraws>0&&g&&!g.isContextLost()&&g.getError()===g.NO_ERROR;''')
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
    start=screenshot(b);assert '0 / 4' in status(b)
    for i,(x,z) in enumerate([(-1.65,-.65),(-1.2,1.25),(.05,1.55),(1.15,1.35)]):
        p=at(b,x,.19,z);touch(b,p)
        if i==0:
            touch(b,p);assert '1 / 4' in status(b)
    assert '差し口' in status(b)
    ready=screenshot(b);assert ready!=start
    lens=at(b,-2.1,.24,.9);socket=at(b,0,.67,-1);floor=at(b,1.8,.2,1)
    for dst,end in [(socket,'touchCancel'),(floor,'touchEnd')]:
        moved(b,'touchStart',lens);moved(b,'touchMove',dst);moved(b,end,dst);assert '差し口' in status(b)
    moved(b,'touchStart',lens);moved(b,'touchMove',socket);moved(b,'touchEnd',socket)
    assert '5個' in status(b) and '遠くの星' in status(b)
    touch(b,socket);assert '5個' in status(b)
    eventually(lambda:render_ok(b));assert screenshot(b)!=ready
    print(f'{width}x{height}: WebGL stars, real touch capture, cancellation and lens absorption passed',flush=True)
if __name__=='__main__':
    run_fixture(ROOT,('index.html','model.mjs','scene.mjs'),b'<canvas',((390,844),(820,390)),trial)
