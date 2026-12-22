"""Real host/child navigation isolated by distinct ephemeral loopback origins."""
from pathlib import Path
import os
import shutil
import sys
from urllib.error import HTTPError
from urllib.parse import urlsplit
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parents[2]/'quality'/'browser-smoke'))
from chromedriver_fixture import Browser,HTTP,version_line,next_port,rect,eventually
from serve import servers
ELEMENT='element-6066-11e4-a52e-4f735466cecf'
SENTINEL='walk-hub-private-synthetic-marker'
WAREHOUSE='ipad-game.station3d.warehouse-247.v1'
def install(b):
    b.js('''const p=WebGLRenderingContext.prototype,draw=p.drawArrays;window.hubDraws=0;window.hubColors=0;window.hubTouches=0;
      Object.defineProperty(p,'drawArrays',{value:function(...args){const r=draw.apply(this,args);++window.hubDraws;
       if(window.hubDraws===1||window.hubDraws===2||window.hubColors<4){const w=this.drawingBufferWidth,h=this.drawingBufferHeight,colors=new Set();if(w>0&&h>0&&w*h<=4000000){const pixels=new Uint8Array(w*h*4);this.readPixels(0,0,w,h,this.RGBA,this.UNSIGNED_BYTE,pixels);for(let i=0;i<pixels.length;i+=4)colors.add((pixels[i]<<16)|(pixels[i+1]<<8)|pixels[i+2]);}window.hubColors=colors.size;}return r;}});
      document.addEventListener('pointerdown',e=>{if(e.isTrusted&&e.pointerType==='touch')++window.hubTouches;},true);''')
def rendered(b):
    return b.js('''const c=document.querySelector('canvas');const gl=c&&c.getContext('webgl');return window.hubDraws>0&&window.hubColors>=4&&gl&&!gl.isContextLost()&&gl.getError()===gl.NO_ERROR;''')
def to_child(b):
    e=b.api('/element',{'using':'css selector','value':'#sceneFrame'})
    b.api('/frame',{'id':{ELEMENT:e[ELEMENT]}})
def to_host(b):
    b.api('/frame',{'id':None})
def tap(b,target):
    x,y,w,h=rect(b,target);b.touch(x+w/2,y+h/2)
def tap_child(b,target):
    rect(b,'#sceneFrame')
    to_child(b)
    try:x,y,w,h=rect(b,target)
    finally:to_host(b)
    fx,fy,ix,iy=b.js('''const f=document.querySelector('#sceneFrame'),r=f.getBoundingClientRect();return [r.left,r.top,f.clientLeft,f.clientTop];''')
    b.touch(fx+ix+x+w/2,fy+iy+y+h/2)
def walk(b,s,n):
    for _ in range(n):tap(b,f'[data-step="{s}"]')
def frame_ready(b,selector):
    to_child(b)
    try:eventually(lambda:b.js('return !!document.querySelector(arguments[0])',selector))
    finally:to_host(b)
def isolated(b,key,url):
    proof=b.js('''const f=document.querySelector('#sceneFrame');let denied=false;try{void f.contentWindow.location.href;}catch(e){denied=e.name==='SecurityError';}return {count:document.querySelectorAll('iframe').length,src:f.src,sandbox:f.getAttribute('sandbox'),denied,document:f.contentDocument===null,title:f.title};''')
    assert proof['count']==1 and proof['src']==url and proof['sandbox']=='allow-scripts allow-same-origin' and proof['denied'] and proof['document'],proof
    assert proof['title']=={'clock':'待合室','warehouse':'荷物倉庫','tilt':'石庭','ferry':'坂の出口'}[key]
def back(b,where):
    tap(b,'#back')
    eventually(lambda:b.js('return document.querySelectorAll("iframe").length===0&&!document.querySelector("#hub").hidden&&document.activeElement.id==="where"'))
    assert where in b.js('return document.querySelector("#where").textContent')

def watch_receipts(b):
    b.js('''window.clockProbeCount=0;window.clueChanges=0;window.dispatchProbeCount=0;window.dispatchChanges=0;window.ferryProbeCount=0;window.ferryChanges=0;
      addEventListener('message',e=>{if(e.data?.kind==='clock-done')++window.clockProbeCount;if(e.data?.kind==='dispatch-done')++window.dispatchProbeCount;if(e.data?.kind==='ferry-done')++window.ferryProbeCount;});
      new MutationObserver(entries=>window.clueChanges+=entries.length).observe(document.querySelector('#hubClue'),{attributes:true,attributeFilter:['hidden']});
      new MutationObserver(entries=>window.dispatchChanges+=entries.length).observe(document.querySelector('#dispatchGoal'),{attributes:true,attributeFilter:['hidden']});
      new MutationObserver(entries=>window.ferryChanges+=entries.length).observe(document.querySelector('#ferryArrival'),{attributes:true,attributeFilter:['hidden']});''')

def read_init(b):
    to_child(b)
    try:
        eventually(lambda:b.js('return window.__clockInit?.visit>0'))
        return b.js('return window.__clockInit')
    finally:to_host(b)

def sent_fake(b,data,endpoint,other_url=None,dispatch=False,ferry=False):
    probe='ferryProbeCount' if ferry else 'dispatchProbeCount' if dispatch else 'clockProbeCount'
    target='#ferryArrival' if ferry else '#dispatchGoal' if dispatch else '#hubClue'
    before=b.js('return window[arguments[0]]',probe)
    origin=urlsplit(endpoint)
    host=origin.scheme+'://'+origin.netloc
    if other_url:
        b.js('''const f=document.createElement('iframe');f.id='rogue';f.src=arguments[0];f.setAttribute('sandbox','allow-scripts allow-same-origin');document.body.append(f);''',other_url)
        e=b.api('/element',{'using':'css selector','value':'#rogue'})
        b.api('/frame',{'id':{ELEMENT:e[ELEMENT]}})
        try:
            eventually(lambda:b.js('return document.readyState==="complete"&&location.href===arguments[0]',other_url))
            b.js('window.parent.postMessage(arguments[0],arguments[1])',data,host)
        finally:to_host(b)
        eventually(lambda:b.js('return window[arguments[0]]',probe)==before+1)
        b.js("document.querySelector('#rogue').remove()")
    else:
        to_child(b)
        try:b.js('window.parent.postMessage(arguments[0],arguments[1])',data,host)
        finally:to_host(b)
        eventually(lambda:b.js('return window[arguments[0]]',probe)==before+1)
    assert b.js('return document.querySelector(arguments[0]).hidden',target)

def drag_clock(b,end,start=(0,-51)):
    rect(b,'#sceneFrame')
    to_child(b)
    try:x,y,w,h=rect(b,'#face')
    finally:to_host(b)
    fx,fy,ix,iy=b.js('''const f=document.querySelector('#sceneFrame'),r=f.getBoundingClientRect();return [r.left,r.top,f.clientLeft,f.clientTop];''')
    cx,cy=fx+ix+x+w/2,fy+iy+y+h/2
    def mv(dx,dy):return {'type':'pointerMove','duration':150,'origin':'viewport','x':round(cx+dx),'y':round(cy+dy)}
    b.api('/actions',{'actions':[{'type':'pointer','id':'clocktouch','parameters':{'pointerType':'touch'},'actions':[mv(*start),{'type':'pointerDown','button':0},mv(*end),{'type':'pointerUp','button':0}]}]})

def warehouse_hit(b,x,y,z):
    rect(b,'#sceneFrame');to_child(b)
    try:cx,cy,w,h=rect(b,'canvas')
    finally:to_host(b)
    fx,fy,ix,iy=b.js("const f=document.querySelector('#sceneFrame'),r=f.getBoundingClientRect();return [r.left,r.top,f.clientLeft,f.clientTop];")
    u=x-2.5;v=z-2;p=min(w,h)
    b.touch(fx+ix+cx+(w+(u-v)*.866*.23*p)/2,fy+iy+cy+(h-(y*.9-(u+v)*.42)*.28*p)/2)

def warehouse_walk(b,step,n=1):
    for _ in range(n):tap_child(b,f'button[data-d="{step}"]')

def warehouse_status(b):
    to_child(b)
    try:return b.js("return document.querySelector('output').textContent")
    finally:to_host(b)

def dispatch_trial(b):
    # The initial warehouse entry has already moved one step up to (0,1).
    warehouse_hit(b,1,.64,1.33)
    assert '持ち上げた' in warehouse_status(b)
    warehouse_walk(b,'0,1');warehouse_walk(b,'1,0',3);warehouse_walk(b,'0,1')
    warehouse_hit(b,4,.68,3.29)
    assert '失われません' in warehouse_status(b)
    assert b.js('return document.querySelector("#dispatchGoal").hidden')
    warehouse_walk(b,'0,-1',2);warehouse_hit(b,4,.68,1.29)
    warehouse_walk(b,'0,1');warehouse_walk(b,'-1,0',2);warehouse_hit(b,1,.64,3.33)
    warehouse_walk(b,'1,0',2);warehouse_walk(b,'0,1');warehouse_hit(b,4,.68,3.29)
    assert '仕分け完了' in warehouse_status(b)
    warehouse_hit(b,5,1.05,1)
    assert '隣' in warehouse_status(b) and b.js('return document.querySelector("#dispatchGoal").hidden')
    warehouse_walk(b,'0,-1');warehouse_walk(b,'1,0',2);warehouse_hit(b,5,1.05,1)
    eventually(lambda:b.js('return window.dispatchChanges===1 && !document.querySelector("#dispatchGoal").hidden'))
    assert '渡し守ルゥ' in warehouse_status(b)
    warehouse_hit(b,5,1.05,1)
    assert b.js('return window.dispatchProbeCount')==3

def tilt_trial(b,urls):
    position=lambda:b.js('return document.querySelector("#view").dataset.position')
    def open_tilt():
        tap(b,'#tilt');frame_ready(b,'canvas');isolated(b,'tilt',urls['tilt'])
    tap(b,'#tilt');assert b.js('return !document.querySelector("#sceneFrame")')
    p=position();walk(b,'0,-1',3);before=position();assert before!=p
    open_tilt()
    rect(b,'#sceneFrame');to_child(b)
    try:
        assert b.js('return localStorage.getItem(arguments[0])===null',SENTINEL)
        install(b);eventually(lambda:rendered(b))
        assert b.js('return document.querySelector("canvas").dataset.ball==="-.62" || Number(document.querySelector("canvas").dataset.ball)===-.62')
        x,y,w,h=rect(b,'canvas')
        depth=3.3-.8*.91-.04*.414;q=(.04*.91-.8*.414)*2.12/depth
    finally:to_host(b)
    fx,fy,ix,iy=b.js('''const f=document.querySelector('#sceneFrame'),r=f.getBoundingClientRect();return [r.left,r.top,f.clientLeft,f.clientTop];''')
    cx,cy=round(fx+ix+x+w/2),round(fy+iy+y+(1-q)*h/2)
    def edge(x,duration):return {'type':'pointerMove','duration':duration,'origin':'viewport','x':x,'y':cy}
    b.api('/actions',{'actions':[{'type':'pointer','id':'tilt-touch','parameters':{'pointerType':'touch'},'actions':[
        edge(cx,0),{'type':'pointerDown','button':0},edge(cx+60,180),{'type':'pause','duration':550},{'type':'pointerUp','button':0}]}]})
    to_child(b)
    try:
        eventually(lambda:b.js('const d=document.querySelector("canvas").dataset;return Number(d.ball)>-.61 && Number(d.angle)===0 && window.hubTouches>=1;'))
    finally:to_host(b)
    assert position()==before
    tap(b,'#back')
    eventually(lambda:b.js('return !document.querySelector("#sceneFrame") && document.activeElement.id==="tilt"'))
    assert position()==before
    open_tilt()
    to_child(b)
    try:
        eventually(lambda:b.js('const d=document.querySelector("canvas").dataset;return Number(d.ball)===-.62 && Number(d.angle)===0 && d.phase==="play";'))
    finally:to_host(b)
    tap(b,'#back')
    eventually(lambda:b.js('return !document.querySelector("#sceneFrame") && document.activeElement.id==="tilt"'))
    assert position()==before
    walk(b,'0,1',3)

def ferry_steps(click):
    for _ in range(4):click('[data-step="0,1"]')
    click('[data-step="-1,0"]')
    for _ in range(9):click('[data-step="0,1"]')
    click('#rue')

def direct_ferry_denied(b,url):
    b.api('/url',{'url':url})
    eventually(lambda:b.js('return document.readyState==="complete" && !document.querySelector("#rue").hidden'))
    ferry_steps(lambda selector:tap(b,selector))
    assert b.js('return document.querySelector("#reply").hidden && document.querySelector("#status").textContent.includes("駅で宛名札") && !window.__clockInit')

def ferry_trial(b,endpoint,urls,missing):
    tap(b,'#ferry')
    assert b.js('return document.querySelectorAll("iframe").length===0')
    walk(b,'0,1',1)
    before=b.js('return document.querySelector("#view").dataset.position')
    def open_ferry():
        tap(b,'#ferry')
        eventually(lambda:b.js('return !!document.querySelector("#sceneFrame")'))
    def return_ferry():
        tap(b,'#back')
        eventually(lambda:b.js('return !document.querySelector("#sceneFrame") && document.activeElement.id==="ferry"'))
        assert b.js('return document.querySelector("#view").dataset.position')==before
    open_ferry()
    if missing:
        to_child(b)
        try:eventually(lambda:b.js('return document.body.textContent.includes("404")'))
        finally:to_host(b)
        return_ferry()
        assert b.js('return document.querySelector("#ferryArrival").hidden')
        tap(b,'[data-step="-1,0"]')
        assert b.js('return document.querySelector("#view").dataset.position')!=before
        return
    frame_ready(b,'#rue');isolated(b,'ferry',urls['ferry'])
    prev=read_init(b);assert prev['kind']=='ferry-init'
    return_ferry();open_ferry();frame_ready(b,'#rue')
    current=read_init(b)
    assert current['visit']>prev['visit'] and current['token']!=prev['token']
    sent_fake(b,{**prev,'kind':'ferry-done'},endpoint,ferry=True)
    sent_fake(b,{**current,'kind':'ferry-done'},endpoint,urls['ferry'],ferry=True)
    to_child(b)
    try:install(b)
    finally:to_host(b)
    tap_child(b,'#rue')
    to_child(b)
    try:assert b.js('return document.querySelector("#reply").hidden && document.querySelector("#status").textContent.includes("そば")')
    finally:to_host(b)
    ferry_steps(lambda selector:tap_child(b,selector))
    to_child(b)
    try:
        eventually(lambda:rendered(b))
        assert b.js('return !document.querySelector("#reply").hidden && document.querySelector("#rue").hidden && window.hubTouches>=16')
    finally:to_host(b)
    eventually(lambda:b.js('return window.ferryChanges===1 && window.ferryProbeCount===3'))
    return_ferry()
    assert b.js('return !document.querySelector("#ferryArrival").hidden && window.ferryChanges===1')
    open_ferry();frame_ready(b,'#rue');read_init(b)
    ferry_steps(lambda selector:tap_child(b,selector))
    eventually(lambda:b.js('return window.ferryProbeCount===4'))
    assert b.js('return window.ferryChanges===1')
    return_ferry()

def browser_case(b,endpoint,urls,width,height,missing=False,ferry_missing=False):
    b.cdp('Emulation.setDeviceMetricsOverride',width=width,height=height,deviceScaleFactor=1,mobile=True)
    b.cdp('Emulation.setTouchEmulationEnabled',enabled=True)
    if width==390 and not missing and not ferry_missing:direct_ferry_denied(b,urls['ferry'])
    b.api('/url',{'url':endpoint})
    eventually(lambda:b.js('return !!document.querySelector("#view").getContext("webgl") && !document.querySelector("#clock").disabled'))
    b.js('localStorage.setItem(arguments[0],"host-only")',SENTINEL)
    install(b)
    watch_receipts(b)
    assert b.js('return document.querySelector("#ferry").disabled && document.querySelector("#ferryArrival").hidden')
    if not missing: tilt_trial(b,urls)
    tap(b,'#clock');assert b.js('return document.querySelectorAll("iframe").length')==0
    if not missing:
        walk(b,'1,0',3);walk(b,'0,-1',3);tap(b,'#warehouse')
        frame_ready(b,'canvas')
        to_child(b)
        try:assert b.js('return document.readyState==="complete" && !window.__clockInit')
        finally:to_host(b)
        assert b.js('return document.querySelector("#dispatchGoal").hidden')
        back(b,'荷物倉庫');walk(b,'-1,0',6)
    else:
        walk(b,'-1,0',3);walk(b,'0,-1',3)
    eventually(lambda:rendered(b))
    tap(b,'#clock')
    eventually(lambda:b.js('return !!document.querySelector("#sceneFrame")'))
    if missing:
        to_child(b)
        try:
            eventually(lambda:b.js('return document.body.textContent.includes("404")'))
        finally:to_host(b)
        back(b,'待合室')
    else:
        frame_ready(b,'#paper');isolated(b,'clock',urls['clock'])
        prev=read_init(b)
        back(b,'待合室');tap(b,'#clock');frame_ready(b,'#paper')
        current=read_init(b)
        assert current['visit']>prev['visit'] and current['token']!=prev['token']
        done={**current,'kind':'clock-done'}
        sent_fake(b,{**prev,'kind':'clock-done'},endpoint)
        sent_fake(b,{**done,'extra':True},endpoint)
        sent_fake(b,done,endpoint,urls['clock'])
        sent_fake(b,done,endpoint,urls['warehouse'])
        to_child(b)
        try:
            assert b.js('return localStorage.getItem(arguments[0])',SENTINEL) is None
            install(b)
        finally:to_host(b)
        for _ in range(2):tap_child(b,'[data-move="0,-1"]')
        for _ in range(2):tap_child(b,'[data-move="-1,0"]')
        tap_child(b,'#paper')
        to_child(b)
        try:
            eventually(lambda:rendered(b))
            assert b.js('return !document.querySelector("#clue").hidden && window.hubTouches>=5')
            b.js('localStorage.setItem(arguments[0],"clock-only")',SENTINEL)
        finally:to_host(b)
        for _ in range(4):tap_child(b,'[data-move="1,0"]')
        for _ in range(2):tap_child(b,'[data-move="0,-1"]')
        tap_child(b,'#clock')
        to_child(b)
        try:assert b.js('return !document.querySelector("#closeup").hidden')
        finally:to_host(b)
        drag_clock(b,(51,0))
        assert b.js('return document.querySelector("#hubClue").hidden')
        drag_clock(b,(-43,25),(51,0))
        to_child(b)
        try:
            eventually(lambda:b.js('return !document.querySelector("#owner").hidden && window.hubTouches>=2'))
            assert b.js('return document.querySelector("#status").textContent.includes("持ち主")')
        finally:to_host(b)
        eventually(lambda:b.js('return !document.querySelector("#hubClue").hidden && window.clueChanges===1'))
        back(b,'待合室')
        assert b.js('return !document.querySelector("#hubClue").hidden && window.clueChanges===1')
    walk(b,'1,0',6);tap(b,'#warehouse')
    frame_ready(b,'canvas');isolated(b,'warehouse',urls['warehouse'])
    if not missing:
        old_dispatch=read_init(b)
        assert old_dispatch['kind']=='dispatch-init'
        back(b,'荷物倉庫');tap(b,'#warehouse');frame_ready(b,'canvas')
        current_dispatch=read_init(b)
        assert current_dispatch['visit']>old_dispatch['visit'] and current_dispatch['token']!=old_dispatch['token']
        sent_fake(b,{**old_dispatch,'kind':'dispatch-done'},endpoint,dispatch=True)
        sent_fake(b,{**current_dispatch,'kind':'dispatch-done'},endpoint,urls['warehouse'],dispatch=True)
    to_child(b)
    try:
        assert b.js('return localStorage.getItem(arguments[0])',SENTINEL) is None
        install(b)
    finally:to_host(b)
    tap_child(b,'button[data-d="0,-1"]')
    to_child(b)
    try:
        eventually(lambda:rendered(b))
        assert b.js('return JSON.parse(localStorage.getItem(arguments[0])).z===1 && window.hubTouches>=1',WAREHOUSE)
    finally:to_host(b)
    if not missing:
        dispatch_trial(b)
    back(b,'荷物倉庫')
    if not missing:
        assert b.js('return document.querySelector("#dispatchGoal").textContent.includes("ルゥ") && window.dispatchChanges===1')
        tap(b,'#warehouse');frame_ready(b,'canvas')
        warehouse_hit(b,5,1.05,1)
        assert b.js('return window.dispatchProbeCount===3 && window.dispatchChanges===1')
        back(b,'荷物倉庫')
    assert b.js('return localStorage.getItem(arguments[0])',SENTINEL)=='host-only'
    assert b.js('return localStorage.getItem(arguments[0])',WAREHOUSE) is None
    if not missing:ferry_trial(b,endpoint,urls,ferry_missing)
    print(f'{width}x{height}: isolated real 3D foyer/child navigation; failed child={missing}; actual touch and return',flush=True)

def headers_case(endpoint,urls):
    with HTTP.open(endpoint,timeout=3) as r:
        csp=r.headers['Content-Security-Policy']
    origins=' '.join(u.rsplit('/',2)[0] for u in urls.values())
    assert f'frame-src {origins};' in csp and 'frame-ancestors \'none\'' in csp
    for url in urls.values():
        try: HTTP.open(url+'not-allowed',timeout=3)
        except HTTPError as e: assert e.code==404
        else: raise AssertionError('Unexpected child file served')

def main():
    chrome=shutil.which('google-chrome') or shutil.which('google-chrome-stable')
    driver=shutil.which('chromedriver')
    if not driver and os.environ.get('CHROMEWEBDRIVER'):
        driver=str(Path(os.environ['CHROMEWEBDRIVER'])/'chromedriver')
    assert chrome and driver and Path(driver).is_file()
    for exe in (chrome,driver): print(version_line(exe),flush=True)
    for width,height,failed in ((390,844,None),(820,390,None),(390,844,'clock'),(390,844,'ferry')):
        with servers(failed,probe=True) as (endpoint,urls):
            headers_case(endpoint,urls)
            b=Browser(driver,chrome,next_port())
            try:browser_case(b,endpoint,urls,width,height,failed=='clock',failed=='ferry')
            finally:b.close()
if __name__=='__main__':
    main()
