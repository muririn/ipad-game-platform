"""Real Chrome/WebGL bench repair with near-object touch and cancellation."""
from pathlib import Path
import sys
from time import sleep
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parents[1]/'quality'/'browser-smoke'))
from chromedriver_fixture import run_fixture,eventually,rect
PROBE="""(()=>{const p=WebGLRenderingContext.prototype,draw=p.drawArrays;
window.benchPaint=0;window.benchProof=null;window.benchDown=0;
Object.defineProperty(p,'drawArrays',{value:function(...args){const result=draw.apply(this,args);++window.benchPaint;
const w=this.drawingBufferWidth,h=this.drawingBufferHeight;if(w&&h&&w*h<=2000000){
 const a=new Uint8Array(w*h*4);this.readPixels(0,0,w,h,this.RGBA,this.UNSIGNED_BYTE,a);let hash=2166136261;const colors=new Set();
 for(let i=0;i<a.length;i+=32){hash=Math.imul(hash^a[i],16777619);hash=Math.imul(hash^a[i+1],16777619);hash=Math.imul(hash^a[i+2],16777619);colors.add((a[i]<<16)|(a[i+1]<<8)|a[i+2]);}window.benchProof={hash:hash>>>0,colors:colors.size};
}return result;}});
document.addEventListener('pointerdown',e=>{if(e.isTrusted&&e.pointerType==='touch'&&e.target.tagName==='CANVAS')++window.benchDown;},true);
})()"""
def state(b):
    return b.js('''const d=document.querySelector('canvas').dataset;return {kind:d.kind,rejected:Number(d.rejected),line:Number(d.line)};''')
def point(b,x,y,z):
    l,t,w,h=rect(b,'canvas')
    return l+(1+(.8*x-.55*z)/3.8)*w/2,t+(1-(-.3*x-.44*z+.9*y)/2.9)*h/2
def touches(b,kind,points):
    b.cdp('Input.dispatchTouchEvent',type=kind,touchPoints=[{'id':i,'x':x,'y':y} for i,x,y in points])
def tap(b,p):
    x,y=point(b,*p);touches(b,'touchStart',[(1,x,y)]);sleep(.08);touches(b,'touchEnd',[]);sleep(.12)
def drag(b,a,z,finish='touchEnd'):
    x,y=point(b,*a);u,v=point(b,*z)
    touches(b,'touchStart',[(1,x,y)]);touches(b,'touchMove',[(1,u,v)]);touches(b,finish,[]);sleep(.15)
def proof(b):
    return b.js('return window.benchProof')
def trial(b,endpoint,w,h):
    b.cdp('Emulation.setDeviceMetricsOverride',width=w,height=h,deviceScaleFactor=1,mobile=True)
    b.cdp('Emulation.setTouchEmulationEnabled',enabled=True)
    b.cdp('Page.addScriptToEvaluateOnNewDocument',source=PROBE);b.api('/url',{'url':endpoint})
    eventually(lambda:proof(b) and proof(b)['colors']>4 and state(b)['kind']=='ground')
    before=proof(b)['hash'];tap(b,(-1.25,.16,.57));assert state(b)['kind']=='ground'
    tap(b,(-.65,0,.57));tap(b,(-1.25,.16,.57))
    eventually(lambda:state(b)['kind']=='held');assert proof(b)['hash']!=before
    tap(b,(-.30,0,-.06))
    drag(b,(-.49,.16,-.02),(-.43,.16,-.62))
    eventually(lambda:state(b)['rejected']==1);assert state(b)['kind']=='held'
    tap(b,(.38,0,-.06))
    drag(b,(.19,.16,-.02),(.48,.16,-.62),'touchCancel');assert state(b)['kind']=='held' and state(b)['line']==0
    drag(b,(.19,.16,-.02),(.48,.16,-.62))
    eventually(lambda:state(b)['kind']=='wedged' and state(b)['line']==1)
    fixed=proof(b)['hash'];count=b.js('return window.benchPaint');sleep(.3)
    assert proof(b)['hash']==fixed and b.js('return window.benchPaint')==count
    assert b.js('return window.benchDown>=8 && !document.querySelector("canvas").getContext("webgl").isContextLost()')
    print(f'{w}x{h}: real bench, pickup, rejected foot, cancellation, fit and stable image',flush=True)
if __name__=='__main__':
    run_fixture(ROOT,('index.html','model.mjs','scene.mjs'),b'<canvas',((390,844),(820,390)),trial)
