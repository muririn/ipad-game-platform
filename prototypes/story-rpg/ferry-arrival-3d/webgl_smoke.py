"""Real local Chrome: follow the 3D slope and personally hand the card to Rue."""
from pathlib import Path
import sys
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parents[2]/'quality'/'browser-smoke'))
from chromedriver_fixture import eventually,rect,run_fixture

PROBE='''(() => {
 window.ferryPixels=0;window.ferryTouches=0;
 const p=WebGLRenderingContext.prototype,draw=p.drawArrays;
 Object.defineProperty(p,'drawArrays',{value:function(...args){
   const out=draw.apply(this,args);
   if(window.ferryPixels<4&&this.drawingBufferWidth*this.drawingBufferHeight<=4000000){
    const w=this.drawingBufferWidth,h=this.drawingBufferHeight;const b=new Uint8Array(w*h*4),seen=new Set();
    this.readPixels(0,0,w,h,this.RGBA,this.UNSIGNED_BYTE,b);
    for(let i=0;i<b.length;i+=28)seen.add(b[i]*65536+b[i+1]*256+b[i+2]);
    window.ferryPixels=seen.size;
   }
   return out;
 }});
 document.addEventListener('pointerdown',e=>{if(e.isTrusted&&e.pointerType==='touch')++window.ferryTouches;},true);
})()'''

def tap(browser,selector):
    x,y,w,h=rect(browser,selector)
    assert w>0 and h>0,selector
    browser.touch(x+w/2,y+h/2)

def trial(browser,endpoint,width,height):
    browser.cdp('Emulation.setDeviceMetricsOverride',width=width,height=height,deviceScaleFactor=1,mobile=True)
    browser.cdp('Emulation.setTouchEmulationEnabled',enabled=True)
    browser.cdp('Page.addScriptToEvaluateOnNewDocument',source=PROBE)
    browser.api('/url',{'url':endpoint})
    eventually(lambda:browser.js("""const c=document.querySelector('canvas'),g=c&&c.getContext('webgl');
     return innerWidth===arguments[0]&&innerHeight===arguments[1]&&window.ferryPixels>=4&&g&&!g.isContextLost()&&g.getError()===g.NO_ERROR&&!document.querySelector('#rue').hidden;""",width,height))
    tap(browser,'#rue')
    assert browser.js('return document.querySelector("#reply").hidden && document.querySelector("#status").textContent.includes("そば")')
    for _ in range(4):tap(browser,'[data-step="0,1"]')
    assert browser.js('return document.querySelector("#reply").hidden && document.querySelector("#status").textContent.includes("石壁")')
    tap(browser,'[data-step="-1,0"]')
    for _ in range(9):tap(browser,'[data-step="0,1"]')
    assert browser.js('return document.querySelector("#reply").hidden')
    tap(browser,'#rue')
    eventually(lambda:browser.js("""return !document.querySelector('#reply').hidden&&document.querySelector('#reply').textContent.includes('一席')&&document.querySelector('#rue').hidden&&document.querySelector('#status').textContent.includes('橋')&&window.ferryTouches>=16;"""))
    assert browser.js("return window.ferryPixels>=4 && !document.querySelector('canvas').getContext('webgl').isContextLost()")
    browser.api('/refresh',{})
    eventually(lambda:browser.js('return window.ferryPixels>=4 && !document.querySelector("#rue").hidden'))
    assert browser.js('return document.querySelector("#reply").hidden')
    print(f'{width}x{height}: real WebGL and touch; distant card rejected, slope detour and handover observed',flush=True)

if __name__=='__main__':
    run_fixture(ROOT,('index.html','model.mjs','scene.mjs','play.mjs'),b'<canvas',((390,844),(820,390)),trial)
