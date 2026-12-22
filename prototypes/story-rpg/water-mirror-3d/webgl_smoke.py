"""Real reflected polygon pixels and touch discovery in the independent water mirror."""
from pathlib import Path
import sys
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parents[2]/'quality'/'browser-smoke'))
from chromedriver_fixture import eventually,rect,run_fixture
KEY='ipad-game.station3d.water-mirror-430.v1'
LEGACY='empty-seat-station3d:optional-ticket:v1'
PROBE='''(() => {const p=WebGLRenderingContext.prototype,draw=p.drawArrays;window.mirrorDraws=0;window.mirrorGlyph=0;window.mirrorTouch=0;
Object.defineProperty(p,'drawArrays',{value:function(...args){const r=draw.apply(this,args);++window.mirrorDraws;const w=this.drawingBufferWidth,h=this.drawingBufferHeight;let n=0;if(w>0&&h>0&&w*h<=4000000){const pixels=new Uint8Array(w*h*4);this.readPixels(0,0,w,h,this.RGBA,this.UNSIGNED_BYTE,pixels);for(let i=0;i<pixels.length;i+=4){if(Math.abs(pixels[i]-237)<=1&&Math.abs(pixels[i+1]-201)<=1&&Math.abs(pixels[i+2]-110)<=1)n++;}}window.mirrorGlyph=n;return r;}});
document.addEventListener('pointerdown',e=>{if(e.isTrusted&&e.isPrimary&&e.pointerType==='touch'&&e.target.tagName==='CANVAS')window.mirrorTouch++;},true);})()'''
def tap(b,selector):
    x,y,w,h=rect(b,selector);b.touch(x+w/2,y+h/2)
def glyph(b):
    return b.js('return window.mirrorGlyph')
def rendered(b):
    return b.js('''const gl=document.querySelector('canvas').getContext('webgl');return window.mirrorDraws>0&&gl&&!gl.isContextLost()&&gl.getError()===gl.NO_ERROR;''')
def state(b):
    return b.js('return localStorage.getItem(arguments[0])',KEY)
def pool(b,eye_x,x,z=.43):
    a,t,w,h=rect(b,'canvas');v=-1.5;d=3-z;c=d*.9-v*.435
    nx=(x-eye_x)*1.4/(w/h)/c;ny=(v*.9+d*.435)*1.4/c
    assert -1<nx<1 and -1<ny<1
    return a+(1+nx)*w/2,t+(1-ny)*h/2
def trial(b,url,width,height):
    b.cdp('Emulation.setDeviceMetricsOverride',width=width,height=height,deviceScaleFactor=1,mobile=True)
    b.cdp('Emulation.setTouchEmulationEnabled',enabled=True)
    b.cdp('Emulation.setEmulatedMedia',features=[{'name':'prefers-reduced-motion','value':'reduce' if width>390 else 'no-preference'}])
    b.cdp('Page.addScriptToEvaluateOnNewDocument',source=PROBE)
    b.api('/url',{'url':url});eventually(lambda:rendered(b));assert glyph(b)==0
    b.js('localStorage.setItem(arguments[0],"1")',LEGACY)
    b.touch(*pool(b,2,2.15));assert state(b) is None
    for _ in range(4):tap(b,'[data-move="-1"]')
    eventually(lambda:glyph(b)>0)
    normal=glyph(b)
    b.cdp('Emulation.setEmulatedMedia',features=[{'name':'prefers-reduced-motion','value':'reduce' if width==390 else 'no-preference'}])
    tap(b,'[data-turn]');assert glyph(b)==0
    tap(b,'[data-turn]');eventually(lambda:glyph(b)>0)
    assert glyph(b)==normal, (normal,glyph(b))
    tap(b,'[data-turn]');assert glyph(b)==0
    x,y,w,h=rect(b,'canvas');b.touch(x+w/2,y+h/2);assert state(b) is None
    tap(b,'[data-turn]');eventually(lambda:glyph(b)>0)
    p=pool(b,0,0);b.touch(*p);eventually(lambda:state(b)=='1')
    answer=b.js('return document.querySelector("output").textContent')
    assert answer.startswith('ユイ「') and b.js('return window.mirrorTouch>=3') and rendered(b)
    b.touch(*p);assert b.js('return document.querySelector("output").textContent')==answer
    b.api('/refresh',{});eventually(lambda:rendered(b));assert state(b)=='1'
    assert '覚えている' in b.js('return document.querySelector("output").textContent')
    assert b.js('return localStorage.getItem(arguments[0])',LEGACY)=='1'
    print(f'{width}x{height}: genuine clipped reflection pixels, touch and one discovery',flush=True)
if __name__=='__main__':
    run_fixture(ROOT,('index.html','model.mjs','mirror.mjs','scene.mjs'),b'<canvas',((390,844),(820,390)),trial)
