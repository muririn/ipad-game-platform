"""Actual touch braking and wheel motion in the isolated 3D yard."""
from pathlib import Path
from base64 import b64decode
from time import monotonic,sleep
import sys
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parents[2]/'quality'/'browser-smoke'))
from chromedriver_fixture import eventually,rect,run_fixture
PROBE='''(() => {const p=WebGLRenderingContext.prototype,draw=p.drawArrays;window.cartDraws=0;window.cartTouches=0;window.cartColors=0;
Object.defineProperty(p,'drawArrays',{value:function(...args){const r=draw.apply(this,args);if(++window.cartDraws===2){const w=this.drawingBufferWidth,h=this.drawingBufferHeight,colors=new Set();if(w>0&&h>0&&w*h<=4000000){const pixels=new Uint8Array(w*h*4);this.readPixels(0,0,w,h,this.RGBA,this.UNSIGNED_BYTE,pixels);for(let i=0;i<pixels.length;i+=4)colors.add((pixels[i]<<16)|(pixels[i+1]<<8)|pixels[i+2]);}window.cartColors=colors.size;}return r;}});
document.addEventListener('pointerdown',e=>{if(e.isTrusted&&e.isPrimary&&e.pointerType==='touch'&&e.target.id==='yard')++window.cartTouches;},true);})()'''
def state(b):
    return b.js('''const s=document.querySelector('#status'),r=document.querySelector('#target').getBoundingClientRect();return {phase:s.dataset.phase,z:Number(s.dataset.cartZ),speed:document.querySelector('meter').value,reward:!document.querySelector('#reward').hidden,point:[r.left+r.width/2,r.top+r.height/2]};''')
def render_ok(b):
    return b.js('''const gl=document.querySelector('canvas').getContext('webgl');return window.cartDraws>=2&&window.cartColors>=4&&gl&&!gl.isContextLost()&&gl.getError()===gl.NO_ERROR;''')
def shot(b):
    [e]=b.api('/elements',{'using':'css selector','value':'canvas'})
    png=b64decode(b.api(f'/element/{e["element-6066-11e4-a52e-4f735466cecf"]}/screenshot'),validate=True)
    assert png[:8]==b'\x89PNG\r\n\x1a\n' and len(png)>200
    return png
def walk(b,step,n):
    for _ in range(n):
        x,y,w,h=rect(b,f'button[data-step="{step}"]');b.touch(x+w/2,y+h/2)
def moved(b,kind,point=None):
    b.cdp('Input.dispatchTouchEvent',type=kind,touchPoints=[] if point is None else [{'x':round(point[0]),'y':round(point[1]),'id':1}])
def tap(b):
    point=state(b)['point'];moved(b,'touchStart',point);moved(b,'touchEnd')
def brake_at(b):
    # Predicate reads the live cart and real projected lever together.
    rect(b,'canvas')
    end=monotonic()+4
    while monotonic()<end:
        s=state(b)
        if s['phase']=='rolling' and 2.10<=s['z']<=2.35:
            moved(b,'touchStart',s['point']);sleep(.82);moved(b,'touchEnd')
            return
        sleep(.025)
    raise AssertionError('rolling cart did not enter the actual braking window')
def trial(b,url,width,height):
    b.cdp('Emulation.setDeviceMetricsOverride',width=width,height=height,deviceScaleFactor=1,mobile=True)
    b.cdp('Emulation.setTouchEmulationEnabled',enabled=True,maxTouchPoints=2)
    b.cdp('Page.addScriptToEvaluateOnNewDocument',source=PROBE)
    b.api('/url',{'url':url});eventually(lambda:render_ok(b))
    rect(b,'canvas');before=shot(b)
    tap(b);eventually(lambda:state(b)['phase']=='rolling')
    walk(b,'0,1',5);brake_at(b)
    eventually(lambda:state(b)['phase']=='parked')
    parked=state(b);assert 2.60<=parked['z']<=3.02 and parked['speed']==0 and parked['reward'],parked
    assert shot(b)!=before and render_ok(b) and b.js('return window.cartTouches>=2')
    b.api('/refresh',{});eventually(lambda:render_ok(b))
    rect(b,'canvas');tap(b);eventually(lambda:state(b)['phase']=='rolling')
    moved(b,'touchStart',state(b)['point']);sleep(.10);moved(b,'touchCancel')
    eventually(lambda:state(b)['speed']>.2);assert not state(b)['reward']
    walk(b,'0,1',10)
    eventually(lambda:state(b)['phase']=='bumper')
    assert not state(b)['reward'];rect(b,'canvas')
    start=state(b)['z'];tap(b);eventually(lambda:state(b)['z']<start)
    print(f'{width}x{height}: actual cart motion, brake, parked reward, cancellation, overshoot and pushback',flush=True)
if __name__=='__main__':
    run_fixture(ROOT,('index.html','model.mjs','yard.mjs','play.mjs'),b'<canvas',((390,844),(820,390)),trial)
