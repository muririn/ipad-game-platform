"""Verify the standalone clock puzzle in Chrome mobile emulation."""
from pathlib import Path
import sys

ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parents[2]/'quality'/'browser-smoke'))
from chromedriver_fixture import eventually, rect, run_fixture

PROBE='''(() => {
 window.clockProbe={draws:0,touches:0,events:[]};
 const p=WebGLRenderingContext.prototype, draw=p.drawArrays;
 Object.defineProperty(p,'drawArrays',{value:function(...args){
   const out=draw.apply(this,args);++window.clockProbe.draws;return out;
 }});
 for(const type of ['pointerdown','pointerup','pointercancel','lostpointercapture'])document.addEventListener(type,e=>{
  if(e.target.closest('#face')){window.clockProbe.events.push([type,e.pointerId,e.isTrusted,e.isPrimary,Math.round(e.clientX),Math.round(e.clientY)]);if(window.clockProbe.events.length>24)window.clockProbe.events.shift();}
 },true);
 document.addEventListener('pointerdown',e=>{
  if(e.isTrusted&&e.isPrimary&&e.pointerType==='touch'&&e.target.closest('#face'))++window.clockProbe.touches;
 },true);
})()'''

def click(b,selector):
    x,y,w,h=rect(b,selector)
    assert w>0 and h>0,selector
    b.touch(x+w/2,y+h/2)

def walk(b,*steps):
    for direction in steps:
        click(b,'[data-move="'+direction+'"]')

def hidden(b,id):
    return b.js('return document.getElementById(arguments[0]).hidden;',id)

def angle(b):
    return b.js("return document.querySelector('#hand').getAttribute('transform');")

def action(b,*steps):
    b.api('/actions',{'actions':[{'type':'pointer','id':'clocktouch','parameters':{'pointerType':'touch'},'actions':list(steps)}]})

def moved(center,xy):
    x,y=center; dx,dy=xy
    return {'type':'pointerMove','duration':100,'origin':'viewport','x':round(x+dx),'y':round(y+dy)}

UPPER,QUARTER,FORTY=(0,-51),(51,0),(-43,25)
DOWN={'type':'pointerDown','button':0}
UP={'type':'pointerUp','button':0}

def hand_move(b,start,end,between=None):
    x,y,w,h=rect(b,'#face'); center=(x+w/2,y+h/2)
    start_move=moved(center,start); end_move=moved(center,end)
    if between is not None:
        b.js('''const face=document.getElementById('face'), [dx,dy,kind]=arguments;
          window.clockInjected=0;
          function inject(e){
            const r=face.getBoundingClientRect(),x=e.clientX-r.left-r.width/2,y=e.clientY-r.top-r.height/2;
            if(!e.isTrusted||!e.isPrimary||e.pointerType!=='touch'||Math.hypot(x-dx,y-dy)>8)return;
            face.removeEventListener('pointermove',inject);
            window.clockInjected++;
            if(kind==='foreign')face.dispatchEvent(new PointerEvent('pointercancel',{pointerId:e.pointerId+10000}));
            else window.dispatchEvent(new Event('resize'));
          }
          face.addEventListener('pointermove',inject);''',end[0],end[1],between)
    action(b,start_move,DOWN,end_move,UP)
    if between is not None:
        assert b.js('return window.clockInjected;')==1,('expected interruption',between,b.js('return window.clockProbe.events;'))

def start(b,endpoint):
    b.api('/url',{'url':endpoint})
    eventually(lambda: b.js('return window.clockProbe?.draws>0;'))
    proof=b.js('''const c=document.querySelector('canvas'),gl=c.getContext('webgl');
      if(!gl||gl.isContextLost())return null;
      const before=window.clockProbe.draws;window.dispatchEvent(new Event('resize'));
      if(window.clockProbe.draws<=before)return null;
      const a=new Uint8Array(c.width*c.height*4);gl.readPixels(0,0,c.width,c.height,gl.RGBA,gl.UNSIGNED_BYTE,a);
      const seen=new Set();for(let i=0;i<a.length;i+=132)seen.add(a[i]+','+a[i+1]+','+a[i+2]);
      return [innerWidth,innerHeight,gl.getError(),seen.size];''')
    assert proof and proof[2]==0 and proof[3]>=4,proof
    return proof[:2]

def get_paper_and_open_clock(b):
    click(b,'#paper'); assert hidden(b,'clue')
    walk(b,'-1,0','-1,0','0,-1','0,-1')
    click(b,'#paper'); assert hidden(b,'paper') and not hidden(b,'clue')
    assert '16:40' in b.js("return document.getElementById('clue').textContent;")
    walk(b,'1,0','1,0','1,0','1,0','0,-1','0,-1')
    click(b,'#clock'); assert not hidden(b,'closeup')

def trial(b,endpoint,width,height):
    b.cdp('Emulation.setDeviceMetricsOverride',width=width,height=height,deviceScaleFactor=1,mobile=True)
    b.cdp('Emulation.setTouchEmulationEnabled',enabled=True,maxTouchPoints=2)
    b.cdp('Page.addScriptToEvaluateOnNewDocument',source=PROBE)
    assert start(b,endpoint)==[width,height]
    assert hidden(b,'owner') and hidden(b,'clue')
    get_paper_and_open_clock(b)
    hand_move(b,UPPER,QUARTER)
    assert hidden(b,'owner') and angle(b)=='rotate(90 90 90)'
    hand_move(b,QUARTER,FORTY,"foreign")
    actual=(hidden(b,'owner'),hidden(b,'closeup'),angle(b))
    assert actual==(False,True,'rotate(240 90 90)'),(actual,b.js('return window.clockProbe.events;'),b.js('return document.querySelector("#status").textContent;'))
    assert b.js('return window.clockProbe.touches>=2;')
    click(b,'#clock')
    hand_move(b,FORTY,UPPER)
    assert not hidden(b,'owner') and angle(b)=='rotate(240 90 90)'
    assert start(b,endpoint)==[width,height]
    assert hidden(b,'owner') and hidden(b,'clue')
    get_paper_and_open_clock(b)
    hand_move(b,UPPER,FORTY,"resize")
    assert hidden(b,'owner') and hidden(b,'closeup') and angle(b)=='rotate(0 90 90)'
    click(b,'#clock'); hand_move(b,UPPER,FORTY)
    assert not hidden(b,'owner') and b.js('return window.clockProbe.touches>=2;')
    print(f'{width}x{height}: Chrome WebGL pixels and trusted touch, wrong time, cancel and retry passed',flush=True)

def main():
    run_fixture(ROOT,('index.html','play.mjs','room.mjs','clock.mjs'),b'<canvas',((390,844),(820,390)),trial)

if __name__=='__main__':
    main()
