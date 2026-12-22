from pathlib import Path
import sys
from base64 import b64decode
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parents[1]/'quality'/'browser-smoke'))
from chromedriver_fixture import eventually,rect,run_fixture
PROBE='''(() => {const p=WebGLRenderingContext.prototype,draw=p.drawArrays;window.fireDraws=0;window.fireTouches=0;window.fireColors=0;Object.defineProperty(p,'drawArrays',{value:function(...args){let r=draw.apply(this,args);++window.fireDraws;if(window.fireDraws===2){const w=this.drawingBufferWidth,h=this.drawingBufferHeight,colors=new Set();if(w>0&&h>0&&w*h<=4000000){const pixels=new Uint8Array(w*h*4);this.readPixels(0,0,w,h,this.RGBA,this.UNSIGNED_BYTE,pixels);for(let i=0;i<pixels.length;i+=4)colors.add((pixels[i]<<16)|(pixels[i+1]<<8)|pixels[i+2]);}window.fireColors=colors.size;}return r;}});document.addEventListener('pointerdown',e=>{if(e.isTrusted&&e.isPrimary&&e.pointerType==='touch'&&e.target.id==='field')++window.fireTouches;},true);})()'''
def count(b):
    return b.js("return ['normal','stripe'].map(k=>Number(document.getElementById(k).value));")
def tap(b,s):
    x,y,w,h=rect(b,s);assert min(w,h)>0
    b.touch(x+w/2,y+h/2)
def walk(b,step,n):
    for _ in range(n):tap(b,f'[data-step="{step}"]')
def rendered(b):
    return b.js('''const g=document.querySelector('canvas').getContext('webgl');return window.fireDraws>=2&&window.fireColors>=4&&g&&!g.isContextLost()&&g.getError()===g.NO_ERROR;''')
def screenshot(b):
    [e]=b.api('/elements',{'using':'css selector','value':'canvas'})
    png=b64decode(b.api(f'/element/{e["element-6066-11e4-a52e-4f735466cecf"]}/screenshot'),validate=True)
    assert png[:8]==b'\x89PNG\r\n\x1a\n' and len(png)>200
    return png
def hold(b,ms,inject=None):
    x,y,w,h=rect(b,'#stone');cx=round(x+w/2);cy=round(y+h/2)
    if inject:
        b.js('''const kind=arguments[0], f=document.querySelector('#field');
         f.addEventListener('pointerdown',e=>{if(!e.isTrusted)return;
          window.fireflyInjected=(window.fireflyInjected||0)+1;
          if(kind==='foreign')f.dispatchEvent(new PointerEvent('pointercancel',{pointerId:e.pointerId+10000}));
          else setTimeout(()=>window.dispatchEvent(new Event('resize')),120);
         },{once:true});''',inject)
    b.api('/actions',{'actions':[{'type':'pointer','id':'firefly-touch','parameters':{'pointerType':'touch'},'actions':[
      {'type':'pointerMove','duration':0,'origin':'viewport','x':cx,'y':cy},{'type':'pointerDown','button':0},
      {'type':'pause','duration':ms},{'type':'pointerUp','button':0},
    ]}]})
def trial(b,url,width,height):
    b.cdp('Emulation.setDeviceMetricsOverride',width=width,height=height,deviceScaleFactor=1,mobile=True)
    b.cdp('Emulation.setTouchEmulationEnabled',enabled=True,maxTouchPoints=2)
    b.cdp('Page.addScriptToEvaluateOnNewDocument',source=PROBE)
    b.api('/url',{'url':url})
    try:
        eventually(lambda:rendered(b))
    except AssertionError:
        proof=b.js('''return {draws:window.fireDraws,colors:window.fireColors,canvas:[document.querySelector('canvas').width,document.querySelector('canvas').height],status:document.querySelector('#status').textContent};''')
        raise AssertionError(f'initial WebGL evidence: {width}x{height} {proof}') from None
    initial=screenshot(b);assert count(b)==[0,0]
    tap(b,'[data-bug="2"]');assert count(b)==[0,0]
    tap(b,'[data-bug="0"]');eventually(lambda:count(b)==[1,0])
    walk(b,'1,0',6);walk(b,'0,-1',3)
    hold(b,180);assert count(b)==[1,0]
    hold(b,4250,'resize');assert count(b)==[1,0]
    hold(b,4250,'foreign');eventually(lambda:count(b)==[1,1])
    assert b.js('return window.fireflyInjected===2 && window.fireTouches>=4;')
    hold(b,150);assert count(b)==[1,1]
    assert screenshot(b)!=initial and rendered(b)
    tap(b,'#again');eventually(lambda:count(b)==[0,0])
    tap(b,'[data-bug="0"]');eventually(lambda:count(b)==[1,0])
    walk(b,'1,0',2);walk(b,'0,-1',2);tap(b,'[data-bug="1"]');eventually(lambda:count(b)==[2,0])
    walk(b,'1,0',2);walk(b,'0,-1',1);tap(b,'[data-bug="2"]');eventually(lambda:count(b)==[3,0])
    print(f'{width}x{height}: real WebGL touch, wait, cancel, and two strategy results passed',flush=True)
if __name__=='__main__':
    run_fixture(ROOT,('index.html','model.mjs','river.mjs','play.mjs'),b'<canvas',((390,844),(820,390)),trial)
