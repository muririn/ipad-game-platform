"""Real WebGL tilt board, trusted touch and fixed-step ball control."""
from pathlib import Path
import sys
from time import sleep
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parents[1]/'quality'/'browser-smoke'))
from chromedriver_fixture import run_fixture,eventually,rect
PROBE="""(()=>{const p=WebGLRenderingContext.prototype,draw=p.drawArrays;
window.tiltPaint=0;window.tiltProof=null;window.tiltDown=0;
Object.defineProperty(p,'drawArrays',{value:function(...args){const result=draw.apply(this,args);++window.tiltPaint;
if(window.tiltPaint%8===1){const w=this.drawingBufferWidth,h=this.drawingBufferHeight;if(w&&h&&w*h<=2000000){
 const a=new Uint8Array(w*h*4);this.readPixels(0,0,w,h,this.RGBA,this.UNSIGNED_BYTE,a);let hash=2166136261;const colors=new Set();
 for(let i=0;i<a.length;i+=32){hash=Math.imul(hash^a[i],16777619);hash=Math.imul(hash^a[i+1],16777619);hash=Math.imul(hash^a[i+2],16777619);colors.add((a[i]<<16)|(a[i+1]<<8)|a[i+2]);}window.tiltProof={hash:hash>>>0,colors:colors.size};
}}return result;}});
document.addEventListener('pointerdown',e=>{if(e.isTrusted&&e.pointerType==='touch'&&e.target.tagName==='CANVAS')++window.tiltDown;},true);
})()"""
def state(b):
    return b.js('''const d=document.querySelector('canvas').dataset;return {angle:Number(d.angle),ball:Number(d.ball),phase:d.phase};''')
def handle(b):
    x,y,w,h=rect(b,'canvas')
    depth=3.3-.8*.91-.04*.414
    q=(.04*.91-.8*.414)*2.12/depth
    return x+w/2,y+(1-q)*h/2
def touches(b,kind,points):
    b.cdp('Input.dispatchTouchEvent',type=kind,touchPoints=[{'id':i,'x':x,'y':y} for i,x,y in points])
def tap(b,x,y):
    touches(b,'touchStart',[(1,x,y)]);sleep(.08);touches(b,'touchEnd',[])
def begin(b,delta):
    x,y=handle(b);touches(b,'touchStart',[(1,x,y)]);touches(b,'touchMove',[(1,x+delta,y)])
def reset(b):
    x,y,w,h=rect(b,'#reset');tap(b,x+w/2,y+h/2)
    eventually(lambda:state(b)['phase']=='play' and state(b)['angle']==0 and state(b)['ball']==-.62)
def proof(b):
    return b.js('return window.tiltProof')
def trial(b,endpoint,w,h):
    b.cdp('Emulation.setDeviceMetricsOverride',width=w,height=h,deviceScaleFactor=1,mobile=True)
    b.cdp('Emulation.setTouchEmulationEnabled',enabled=True)
    b.cdp('Page.addScriptToEvaluateOnNewDocument',source=PROBE)
    b.api('/url',{'url':endpoint})
    eventually(lambda:proof(b) and proof(b)['colors']>4 and state(b)['phase']=='play')
    initial=proof(b)['hash'];x,y=handle(b);tap(b,x,y-100);sleep(.15);assert state(b)['ball']==-.62
    tap(b,x,y);assert state(b)['ball']==-.62
    begin(b,60);eventually(lambda:state(b)['angle']>.1 and state(b)['ball']>-.61 and proof(b)['hash']!=initial)
    touches(b,'touchCancel',[]);eventually(lambda:state(b)['angle']==0)
    reset(b);begin(b,60);eventually(lambda:state(b)['phase']=='won',budget=9)
    touches(b,'touchEnd',[]);assert state(b)['angle']==0
    reset(b);begin(b,-60);eventually(lambda:state(b)['phase']=='fall',budget=9)
    touches(b,'touchEnd',[]);reset(b)
    assert b.js('return window.tiltDown>=4 && !document.querySelector("canvas").getContext("webgl").isContextLost()')
    print(f'{w}x{h}: real board, pixels, trusted touch, cancel, win and fall',flush=True)
if __name__=='__main__':
    run_fixture(ROOT,('index.html','model.mjs','scene.mjs'),b'<canvas',((390,844),(820,390)),trial)
