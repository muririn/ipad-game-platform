from argparse import ArgumentParser
from pathlib import Path
from playwright.sync_api import sync_playwright
from compose import compose
import re

parser=ArgumentParser()
parser.add_argument('--v46',required=True,type=Path)
parser.add_argument('--chromium',type=Path)
parser.add_argument('--variant',choices=('all','normal','no-renderer','first-draw-throws','post-ready-draw-throws','nested-escape','missing','throw','partial'),default='all')
args=parser.parse_args()
orig=args.v46.read_bytes()
candidate=compose(orig)
blocked=re.sub(rb'<script id="station-mount">.*?</script>',b'',candidate,flags=re.S)
assert blocked!=candidate and b'id="station-watchdog"' in blocked
assert re.findall(rb'<script id="game">(.*?)</script>',orig,re.S)==re.findall(rb'<script id="game">(.*?)</script>',candidate,re.S)
modes=['normal','no-renderer','first-draw-throws','post-ready-draw-throws','nested-escape','missing','throw','partial'] if args.variant=='all' else [args.variant]
launch_args={'args':['--no-sandbox']}
if args.chromium:launch_args['executable_path']=str(args.chromium.resolve())
with sync_playwright() as p:
 b=p.chromium.launch(**launch_args)
 for w,h in [(390,844),(820,1180),(1180,820)]:
  for failure in modes:
   c=b.new_context(viewport={'width':w,'height':h},has_touch=True,is_mobile=True,reduced_motion='reduce' if w==1180 else 'no-preference')
   errors=[];outside=[];data=orig;requests=[]
   c.route('**/*',lambda r:(requests.append(r.request.url),r.fulfill(body=data,content_type='text/html')) if r.request.url=='http://entry192.local/' else (outside.append(r.request.url),r.abort()))
   g=c.new_page();g.on('pageerror',lambda e:errors.append(str(e)));g.on('console',lambda m:errors.append(m.text) if m.type=='error' else None)
   L=lambda n:g.locator('#'+n)
   c.add_init_script("""(()=>{window.audit={gets:0,sets:0};let g=Storage.prototype.getItem,s=Storage.prototype.setItem;Storage.prototype.getItem=function(...a){window.audit.gets++;return g.apply(this,a)};Storage.prototype.setItem=function(...a){window.audit.sets++;return s.apply(this,a)};window.fixture=()=>g.call(localStorage,'paper-traveler-checkpoint-v1');})();""")
   if failure=='first-draw-throws':
    g.clock.install()
    c.add_init_script("""(()=>{
     window.firstDrawCalls=0;
     const real=CanvasRenderingContext2D.prototype.fillRect;
     CanvasRenderingContext2D.prototype.fillRect=function(...args){
      if(this.canvas.id==='world'){window.firstDrawCalls++;throw new Error('synthetic station first draw failure');}
      return real.apply(this,args);
     };
    })();""")
   if failure=='post-ready-draw-throws':
    c.add_init_script("""(()=>{
     window.stationAfterReady={attempts:0,fail:false};
     const raw=CanvasRenderingContext2D.prototype.fillRect;
     CanvasRenderingContext2D.prototype.fillRect=function(...args){
      if(this.canvas.id==='world'){
       stationAfterReady.attempts++;
       if(stationAfterReady.fail){stationAfterReady.fail=false;throw new Error('synthetic retry after readiness');}
      }
      return raw.apply(this,args);
     };
    })();""")
   def tap(id):L(id).tap(timeout=5500)
   g.goto('http://entry192.local/')
   tap('new-game');tap('station-ticket')
   g.locator('#checkpoints summary').tap();tap('pause')
   original=g.evaluate('window.fixture()');assert original and 'ふちの丸い切符' in original
   data=blocked if failure=="no-renderer" else candidate;g.reload()
   assert L('new-game').is_visible() and L('continue-game').is_visible() and L('open-station-3d').is_visible()
   g.evaluate('window.audit={gets:0,sets:0}')
   assert g.locator('#station-stage>*').count()==0

   if failure in ("missing","throw","partial"):
    g.evaluate("""mode=>{
     const p=HTMLDialogElement.prototype,old=p.showModal;
     if(mode==='missing')p.showModal=undefined;
     else p.showModal=function(){if(mode==='partial')old.call(this);throw new DOMException('synthetic unavailable','NotSupportedError')};
    }""",failure)
    tap('open-station-3d');
    note=L('station-launch-note')
    assert note.is_visible() and '3D試遊を開けません' in note.inner_text()
    assert not L('station-portal').is_visible() and not L('station-portal').evaluate('p=>p.open')
    assert L('station-stage').locator('div').count()==0 and len(requests)==2
    assert L('new-game').is_visible() and L('continue-game').is_visible()
    assert g.evaluate("document.activeElement.id")=='station-launch-note'
    assert original==g.evaluate('window.fixture()') and g.evaluate('window.audit')=={'gets':0,'sets':0}
   else:
    tap('open-station-3d')
    assert L('station-return').is_visible() and not g.locator('iframe').count()
    if failure=='no-renderer':
     tap('station-return')
     g.wait_for_timeout(4200)
     assert not L('station-portal').is_visible()
     tap('open-station-3d')
     L('station-retry').wait_for(state='visible',timeout=5800)
     assert '表示できません' in L('boot-192-status-copy').inner_text()
     tap('station-retry')
     L('station-retry').wait_for(state='visible',timeout=5800)
    elif failure=='first-draw-throws':
     g.clock.run_for(125)
     assert g.evaluate('window.firstDrawCalls')==1
     assert L('boot-192-status').is_visible() and not L('station-retry').is_visible()
     g.clock.run_for(4100)
     assert L('station-retry').is_visible() and '本編の記録は変更していません' in L('boot-192-status-copy').inner_text()
     assert not L('station-stage').locator('canvas').count()
     g.clock.run_for(4100)
     assert g.evaluate('window.firstDrawCalls')==1  # No automatic retry.
    elif failure=='nested-escape':
     L('boot-192-status').wait_for(state='hidden',timeout=5800)
     stage=L('station-stage')
     inner_focus=lambda:stage.evaluate("(e)=>e.firstElementChild.shadowRoot.activeElement?.id")
     assert g.evaluate("document.activeElement.id")=='station-return'
     stage.locator('#begin').tap();stage.locator('#menu').tap()
     assert inner_focus()=='modal-primary'
     g.keyboard.press('Tab');assert inner_focus()=='modal-secondary'
     g.keyboard.press('Shift+Tab');assert inner_focus()=='modal-primary'
     g.keyboard.press('Escape')
     stage.locator('#modal').wait_for(state='hidden',timeout=2500)
     assert L('station-portal').is_visible() and inner_focus()=='menu'
     g.keyboard.press('Escape')
     L('station-portal').wait_for(state='hidden',timeout=2500)
    else:
     L('boot-192-status').wait_for(state='hidden',timeout=5800)
     stage=L('station-stage')
     assert stage.locator('#world').evaluate('c=>c.width>0&&c.height>0&&c.getContext("2d").getImageData(0,0,1,1).data[3]===255')
     stage.locator('#begin').tap()
     if failure=='post-ready-draw-throws':
      for attempt in range(3):
       g.evaluate('stationAfterReady.fail=true')
       L('station-retry').wait_for(state='visible',timeout=2500)
       assert '途中で停止' in L('boot-192-status-copy').inner_text()
       assert not stage.locator('canvas').count()
       attempts=g.evaluate('stationAfterReady.attempts')
       g.wait_for_timeout(180)
       assert attempts==g.evaluate('stationAfterReady.attempts'), 'unexpected retry'
       if attempt<2:
        tap('station-retry')
        L('boot-192-status').wait_for(state='hidden',timeout=5800)
        assert g.evaluate('stationAfterReady.attempts')>=attempts+2
        stage.locator('#begin').tap()
      tap('station-return')
      assert original==g.evaluate('window.fixture()') and g.evaluate('window.audit')=={'gets':0,'sets':0}
      assert L('station-stage').locator('div').count()==0
      tap('open-station-3d')
      L('boot-192-status').wait_for(state='hidden',timeout=5800)
      stage.locator('#begin').tap()
     pad=stage.locator('#pad');q=pad.bounding_box()
     x,y=q['x']+q['width']/2,q['y']+q['height']/2
     dev=c.new_cdp_session(g)
     dev.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x,'y':y}]})
     dev.send('Input.dispatchTouchEvent',{'type':'touchMove','touchPoints':[{'x':x,'y':y-q['height']*.35}]})
     try:
      if failure=='post-ready-draw-throws':
       for _ in range(110):
        if stage.locator('#act').is_enabled():break
        g.wait_for_timeout(42)
      else:
       g.wait_for_timeout(1320)
     finally:
      dev.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
     stage.locator('#act').tap(timeout=3500)
     assert stage.locator('#modal-title').inner_text()=='ユイ'
     assert stage.locator('#yui').evaluate('(im)=>im.complete&&im.naturalWidth>0')
    if failure!='nested-escape':tap('station-return')
    assert not L('station-portal').is_visible() and g.evaluate("document.activeElement.id")=='open-station-3d'
    assert original==g.evaluate('window.fixture()') and g.evaluate('window.audit')=={'gets':0,'sets':0}
    assert L('station-stage').locator('div').count()==0 and len(requests)==2
   tap('continue-game')
   assert L('story-stage').is_visible() and L('station-doorway').is_visible() and g.evaluate('window.fixture()')==original
   if failure=='first-draw-throws':
    # Only this injected exception is expected; delivery can include its stack.
    expected='synthetic station first draw failure'
    injected=[e for e in errors if e.splitlines()[0] in (expected,'Error: '+expected)]
    assert len(injected)<=1,injected
    errors=[e for e in errors if e not in injected]
   assert not errors and not outside,(errors,outside)
   evidence={'normal':'real renderer/touch/portrait', 'no-renderer':'initial abort + deadline + explicit retry', 'first-draw-throws':'mounted renderer fails before readiness; watchdog with no auto retry', 'post-ready-draw-throws':'real paint, post-ready failure + two explicit retries that fail, safe return, reopen and touch', 'nested-escape':'menu Tab loop, first Escape closes only menu, second restores title focus'}.get(failure,'accessible dialog fallback without boot')
   print(w,h,failure,evidence,'unchanged old save restores PASS',flush=True)
   c.close()
