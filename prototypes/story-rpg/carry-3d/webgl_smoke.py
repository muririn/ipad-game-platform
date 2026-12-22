"""Carry-specific scenario; browser transport is shared."""
from pathlib import Path
import sys
from time import sleep

ROOT = Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parents[2]/'quality'/'browser-smoke'))
from chromedriver_fixture import eventually, run_fixture
KEY = 'ipad-game.station3d.carry-439.v1'
SENTINEL = 'empty-seat-station3d:optional-ticket:v1'
PROBE = '''(() => {
  const p = WebGLRenderingContext.prototype;
  const draw = p.drawArrays;
  window.carryDraws = 0;window.carryFrame=null;window.carrySerial=0;
  const pending=new WeakSet();window.carryEvents=[];
  for(const type of ['pointerdown','pointerup','pointercancel','click','gotpointercapture','lostpointercapture']){
    document.addEventListener(type,e=>{const target=e.target.closest('button')?.dataset.d||e.target.tagName;
      window.carryEvents.push([e.type,e.isTrusted,e.pointerType||'',e.pointerId??-1,e.isPrimary??false,e.clientX,e.clientY,target]);
      if(window.carryEvents.length>24)window.carryEvents.shift();
    },true);
  }
  Object.defineProperty(p, 'drawArrays', {value:function(...args) {
    const result = draw.apply(this, args); ++window.carryDraws;
    if(!pending.has(this)){pending.add(this);queueMicrotask(()=>{
      pending.delete(this);const w=this.drawingBufferWidth,h=this.drawingBufferHeight;
      if(!w||!h||w*h>2000000||this.isContextLost())return;
      const pixels=new Uint8Array(w*h*4);this.readPixels(0,0,w,h,this.RGBA,this.UNSIGNED_BYTE,pixels);
      let hash=2166136261;const colors=new Set();
      for(let i=0;i<pixels.length;i+=16){hash=Math.imul(hash^pixels[i],16777619);hash=Math.imul(hash^pixels[i+1],16777619);hash=Math.imul(hash^pixels[i+2],16777619);colors.add((pixels[i]<<16)|(pixels[i+1]<<8)|pixels[i+2]);}
      window.carryFrame={hash:hash>>>0,colors:colors.size,serial:++window.carrySerial};
    });}
    return result;
  }});
})()'''

def state(browser):
    return browser.js('return JSON.parse(localStorage.getItem(arguments[0]));', KEY)


def rect(browser, selector):
    result=browser.js('const e=document.querySelector(arguments[0]),r=e.getBoundingClientRect(),v=visualViewport;return {rect:[r.left,r.top,r.width,r.height],visible:r.left>=v.offsetLeft&&r.top>=v.offsetTop&&r.right<=v.offsetLeft+v.width&&r.bottom<=v.offsetTop+v.height,viewport:[v.offsetLeft,v.offsetTop,v.scale,v.width,v.height]};',selector)
    assert result['visible'],('fixture controls must remain inside visual viewport',selector,result)
    return result['rect']


def walk(browser, step, count=1):
    for _ in range(count):
        x, y, w, h = rect(browser, 'button[data-d="'+step+'"]')
        target=browser.js('return document.elementFromPoint(arguments[0],arguments[1])?.closest("button")?.dataset.d',x+w/2,y+h/2)
        assert target==step,('nav target',step,target)
        tap(browser,x+w/2,y+h/2)


def frame_signature(browser):
    result=browser.js('return window.carryFrame')
    assert result and result['colors']>3,result
    return result

def rendered(browser):
    return browser.js('''const canvas=document.querySelector('canvas');
      const gl=canvas.getContext('webgl'); return window.carryDraws>20 && !!gl && !gl.isContextLost() && gl.getError()===gl.NO_ERROR;''')


def point(b,x,y,z):
    left,top,w,h=rect(b,'canvas');u,v=x-2.5,z-2;m=min(w,h)
    return round(left+(w+(u-v)*.866*.20*m)/2),round(top+(h-(y*.9-(u+v)*.42)*.25*m)/2)
def current_handle(b):
    s=state(b) or {'x':2,'z':3,'axis':'z','phase':'near'}
    x,z=(s['x']-1.62,s['z']) if s['axis']=='x' else (s['x'],s['z']+1.62)
    return point(b,x,.58 if s['phase']=='carry' else .48,z)
def fingers(b,kind,points):
    b.cdp('Input.dispatchTouchEvent',type=kind,touchPoints=[{'id':i,'x':x,'y':y} for i,x,y in points])
def tap(b,x,y):
    fingers(b,'touchStart',[(1,x,y)]);sleep(.08);fingers(b,'touchEnd',[])
def swing(b,finish):
    x,y=current_handle(b);fingers(b,'touchStart',[(1,x,y)]);fingers(b,'touchMove',[(1,x+48,y)])
    fingers(b,finish,[])
def trial(b,endpoint,width,height):
    b.cdp('Emulation.setDeviceMetricsOverride',width=width,height=height,deviceScaleFactor=1,mobile=True)
    b.cdp('Emulation.setTouchEmulationEnabled',enabled=True)
    b.cdp('Page.addScriptToEvaluateOnNewDocument',source=PROBE)
    b.api('/url',{'url':endpoint});eventually(lambda:rendered(b))
    b.js('localStorage.setItem(arguments[0],"1")',SENTINEL)
    tap(b,*current_handle(b));assert state(b) is None
    # Real WebDriver Space on a native button exercises the pointerless click fallback.
    [button]=b.api('/elements',{'using':'css selector','value':'button[data-d="1,0"]'})
    button_id=button['element-6066-11e4-a52e-4f735466cecf']
    b.js("""window.carryKeyboard=0;document.querySelector('nav').addEventListener('click',e=>{if(e.isTrusted&&e.detail===0&&!e.pointerType)++window.carryKeyboard;});""")
    b.api(f'/element/{button_id}/value',{'text':' ','value':[' ']})
    assert state(b)['px']==.5 and state(b)['phase']=='near' and b.js('return window.carryKeyboard')==1
    walk(b,'1,0',2);swing(b,'touchCancel');assert state(b)['phase']=='near'
    tap(b,*current_handle(b));assert state(b)['phase']=='carry'
    walk(b,'1,0',3);blocked=state(b);assert blocked['x']==3.5
    walk(b,'1,0');assert state(b)==blocked and '角が当たる' in b.js('return document.querySelector("output").textContent')
    swing(b,'touchEnd');assert state(b)==blocked
    b.api('/refresh',{});eventually(lambda:rendered(b));assert state(b)==blocked
    walk(b,'-1,0',3);before=state(b);image=frame_signature(b)
    swing(b,'touchCancel');assert state(b)==before
    swing(b,'touchEnd');eventually(lambda:state(b)['axis']=='x');eventually(lambda:frame_signature(b)['serial']>image['serial'] and frame_signature(b)['hash']!=image['hash'])
    assert (state(b)['x'],state(b)['z'],state(b)['phase'])==(2,3,'carry'),state(b)
    b.js("""window.carryNavReleases=0;document.querySelector('nav').addEventListener('pointerup',e=>{if(e.isTrusted&&e.isPrimary&&e.pointerType==='touch'&&e.target.closest('button')?.dataset.d==='1,0')++window.carryNavReleases;});""")
    for i in range(1,9):
        walk(b,'1,0')
        expected=2+i*.5
        try:eventually(lambda:state(b)['x']==expected)
        except AssertionError as error:raise AssertionError(('expected movement',expected,state(b),b.js('return window.carryNavReleases'),rendered(b),b.js('return window.carryEvents'),b.js('return [visualViewport.offsetLeft,visualViewport.offsetTop,visualViewport.scale,visualViewport.width,visualViewport.height]'))) from error
        assert state(b)['z']==3 and state(b)['phase']=='carry'
        assert b.js('return window.carryNavReleases')==i
    assert state(b)['x']==6 and state(b)['z']==3
    tap(b,*current_handle(b));done=state(b);assert done['phase']=='set' and rendered(b)
    b.api('/refresh',{});eventually(lambda:rendered(b));tap(b,*current_handle(b));assert state(b)==done
    assert b.js('return localStorage.getItem(arguments[0])',SENTINEL)=='1'
    print(f'{width}x{height}: actual 3D box, collision, rotation, touch and placement',flush=True)
if __name__=='__main__':
    run_fixture(ROOT,('index.html','scene.mjs','model.mjs'),b'<canvas',((390,844),(820,615)),trial)
