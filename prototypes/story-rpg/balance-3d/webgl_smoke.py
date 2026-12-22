from base64 import b64decode
from pathlib import Path
import sys
ROOT = Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parents[2]/'quality'/'browser-smoke'))
from chromedriver_fixture import eventually, run_fixture, rect
KEY='ipad-game.station3d.balance-284.v1'
WAREHOUSE_KEY='ipad-game.station3d.warehouse-247.v1'
LEGACY='empty-seat-station3d:optional-ticket:v1'
PROBE='''(() => {
 const p=WebGLRenderingContext.prototype,draw=p.drawArrays;
 window.balanceDraws=0;
 Object.defineProperty(p,'drawArrays',{value:function(...args){
 const result=draw.apply(this,args);++window.balanceDraws;return result;
 }});
})()'''
def state(b):
    return b.js('return JSON.parse(localStorage.getItem(arguments[0]));',KEY)
def live(b):
    return b.js('return document.querySelector("output").textContent;')
def walk(b,step,count=1):
    for _ in range(count):
        x,y,w,h=rect(b,f'button[data-d="{step}"]')
        b.touch(x+w/2,y+h/2)
def hit(b,x,z,y,depth=0):
    left,top,w,h=rect(b,'canvas')
    u,v=x-2.5,z-2+depth
    b.touch(left+(w+(u-v)*.866*.23*min(w,h))/2,top+(h-(y*.9-(u+v)*.42)*.28*min(w,h))/2)
def pan(b,x,moment):
    hit(b,x,1,.99-max(-2,min(2,moment))*(x-3.5)*.17)
def canvas_png(b):
    [element]=b.api('/elements',{'using':'css selector','value':'canvas'})
    item=element['element-6066-11e4-a52e-4f735466cecf']
    png=b64decode(b.api(f'/element/{item}/screenshot'),validate=True)
    assert png[:8]==b'\x89PNG\r\n\x1a\n' and len(png)>200
    return png
def rendered(b):
    return b.js('''const gl=document.querySelector('canvas').getContext('webgl');
      return window.balanceDraws>20 && !!gl && !gl.isContextLost() && gl.getError()===gl.NO_ERROR;''')
def trial(b,endpoint,width,height):
    b.cdp('Emulation.setDeviceMetricsOverride',width=width,height=height,deviceScaleFactor=1,mobile=True)
    b.cdp('Emulation.setTouchEmulationEnabled',enabled=True)
    b.cdp('Emulation.setEmulatedMedia',features=[{'name':'prefers-reduced-motion','value':'reduce'}])
    b.cdp('Page.addScriptToEvaluateOnNewDocument',source=PROBE)
    b.api('/url',{'url':endpoint})
    eventually(lambda:rendered(b))
    b.js('localStorage.setItem(arguments[0],"1");localStorage.setItem(arguments[1],arguments[2]);',LEGACY,WAREHOUSE_KEY,'{"fixture":true}')
    fresh=canvas_png(b)
    hit(b,1,1,.68)
    assert state(b) is None and '隣' in live(b)
    walk(b,'0,-1')
    assert (state(b)['x'],state(b)['z'])==(0,1)
    walk(b,'1,0')
    assert (state(b)['x'],state(b)['z'])==(0,1)
    hit(b,1,1,.68);assert state(b)['held']=='wood'
    hit(b,1,1,.68);assert state(b)['held'] is None and state(b)['wood']=='home' and '戻した' in live(b)
    hit(b,1,1,.68);assert state(b)['held']=='wood'
    walk(b,'0,1');walk(b,'1,0',2)
    pan(b,2,0);assert state(b)['wood']=='leftOuter' and state(b)['held'] is None
    walk(b,'0,1');hit(b,1,3,.68);assert state(b)['held']=='iron'
    walk(b,'0,-1');walk(b,'1,0',3)
    pan(b,5,-2);assert state(b)['iron']=='rightOuter'
    walk(b,'-1,0')
    wrong=state(b);wrong_png=canvas_png(b)
    hit(b,4,3,.56,.28)
    assert state(b)==wrong and not wrong['discovered'] and 'まだ引き出せない' in live(b)
    b.api('/refresh',{});eventually(lambda:rendered(b));assert state(b)==wrong
    walk(b,'1,0');pan(b,5,2);assert state(b)['held']=='iron'
    walk(b,'-1,0');pan(b,4,-2)
    even=state(b)
    assert even['held'] is None and even['wood']=='leftOuter' and even['iron']=='rightInner' and not even['discovered']
    assert '釣り合った' in live(b)
    even_png=canvas_png(b);assert even_png not in (fresh,wrong_png)
    hit(b,4,3,.56,.28)
    done=state(b);assert done['discovered'] is True and '修理メモ' in live(b)
    assert canvas_png(b)!=even_png and rendered(b)
    b.api('/refresh',{});eventually(lambda:rendered(b))
    assert state(b)==done
    draw_count=b.js('return window.balanceDraws')
    hit(b,4,3,.56,.28)
    assert state(b)==done and b.js('return window.balanceDraws')==draw_count
    assert b.js('return [localStorage.getItem(arguments[0]),JSON.parse(localStorage.getItem(arguments[1])).fixture]',LEGACY,WAREHOUSE_KEY)==['1',True]
    print(f'{width}x{height}: actual WebGL drawing, return, balance, blocked and persistent drawer passed',flush=True)
if __name__=='__main__':
    run_fixture(ROOT,('index.html','scene.mjs','model.mjs'),b'<canvas',((390,844),(820,390)),trial)
