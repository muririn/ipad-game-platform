from hashlib import sha256
from pathlib import Path
from playwright.sync_api import sync_playwright
import re,json,argparse,sys
from evidence import same_game_script
if sys.flags.optimize:
 raise SystemExit("HOLD: browser assertions are disabled")
parser=argparse.ArgumentParser()
parser.add_argument('--baseline',required=True,type=Path)
parser.add_argument('--baseline-sha',required=True)
parser.add_argument('--candidate',required=True,type=Path)
parser.add_argument('--candidate-sha',required=True)
parser.add_argument('--chromium',required=True,type=Path)
args=parser.parse_args()
orig=args.baseline.read_bytes()
candidate=args.candidate.read_bytes()
if sha256(orig).hexdigest()!=args.baseline_sha or sha256(candidate).hexdigest()!=args.candidate_sha:
 raise SystemExit('HOLD: source SHA mismatch')
blocked=re.sub(rb'<script id="station-mount">.*?</script>',b'',candidate,flags=re.S)
assert blocked!=candidate and b'id="station-watchdog"' in blocked
if not same_game_script(orig,candidate):
 raise SystemExit('HOLD: original game script missing, duplicate, empty or changed')
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=str(args.chromium.resolve()),args=['--no-sandbox'])
 for w,h in [(390,844),(820,1180),(1180,820)]:
  for mode in ('normal','missing','no-ready','throws','no-dialog','throws-dialog','partial-dialog'):
   failure=mode!='normal'

   c=b.new_context(viewport={'width':w,'height':h},has_touch=True,is_mobile=True,reduced_motion='reduce' if w==1180 else 'no-preference',service_workers='block')
   errors=[];outside=[];data=orig;requests=[]
   c.route('**/*',lambda r:(requests.append(r.request.url),r.fulfill(body=data,content_type='text/html')) if r.request.url=='http://entry192.local/' else (outside.append(r.request.url),r.abort()))
   g=c.new_page();g.on('pageerror',lambda e:errors.append(str(e)));g.on('console',lambda m:errors.append(m.text) if m.type=='error' else None)
   L=lambda n:g.locator('#'+n)
   c.add_init_script("""(()=>{window.audit={gets:0,sets:0};let g=Storage.prototype.getItem,s=Storage.prototype.setItem;Storage.prototype.getItem=function(...a){window.audit.gets++;return g.apply(this,a)};Storage.prototype.setItem=function(...a){window.audit.sets++;return s.apply(this,a)};window.fixture=()=>g.call(localStorage,'paper-traveler-checkpoint-v1');})();""")
   def tap(id):L(id).tap(timeout=5500)
   g.goto('http://entry192.local/')
   tap('new-game');tap('station-ticket')
   g.locator('#checkpoints summary').tap();tap('pause')
   original=g.evaluate('window.fixture()');assert original and len(original)<1400
   data=blocked if mode=='missing' else candidate;g.reload()
   g.clock.install()
   if mode=='no-ready':g.evaluate("()=>{window.mountStation192=()=>()=>{};}")
   if mode=='throws':g.evaluate("()=>{window.mountStation192=()=>{throw Error('synthetic mount fault')};}")
   dialog_fault=mode in ('no-dialog','throws-dialog','partial-dialog')
   if dialog_fault:
    g.evaluate("""mode=>{const p=HTMLDialogElement.prototype,old=p.showModal;
      p.showModal=mode==='no-dialog'?undefined:function(){if(mode==='partial-dialog')old.call(this);throw Error('synthetic dialog fault');}
    }""",mode)
   assert L('new-game').is_visible() and L('continue-game').is_visible() and L('open-station-3d').is_visible()
   g.evaluate('window.audit={gets:0,sets:0}')
   assert g.locator('#station-stage>*').count()==0
   tap('open-station-3d')
   if dialog_fault:
    assert not L('station-portal').is_visible() and g.locator('#station-stage>div').count()==0
    assert '3D試遊を開けません' in L('station-launch-note').inner_text()
    assert g.evaluate("document.activeElement.id")=='station-launch-note'
    assert len(requests)==2 and not errors and not outside
    assert original==g.evaluate('window.fixture()') and g.evaluate('window.audit')=={'gets':0,'sets':0}
    tap('continue-game');assert L('story-stage').is_visible() and L('station-doorway').is_visible()
    print(json.dumps({'width':w,'height':h,'case':mode,'status':'pass','sha256':args.candidate_sha}),flush=True)
    c.close();continue
   assert L('station-return').is_visible() and not g.locator('iframe').count()
   p3=g.locator('#station-stage')
   if failure:

    if mode!='throws':assert '準備' in L('boot-192-status-copy').inner_text()
    g.clock.run_for(4200);L('station-retry').wait_for(state='visible',timeout=5800)
    assert '表示できません' in L('boot-192-status-copy').inner_text() and p3.locator('div').count()==0
    assert len(requests)==2
    tap('station-retry')
    g.clock.run_for(4200);L('station-retry').wait_for(state='visible',timeout=5800)
    assert len(requests)==2 and p3.locator('div').count()==0
   else:
    L('boot-192-status').wait_for(state='hidden',timeout=5500)
    assert p3.locator('#start').is_visible()
    assert p3.locator('#world').evaluate('c=>c.width>0&&c.height>0&&c.getContext("2d").getImageData(0,0,1,1).data[3]===255')
    p3.locator('#begin').tap(timeout=3500)
    pad=p3.locator('#pad');q=pad.bounding_box();assert min(q['width'],q['height'])>=44
    x,y=q['x']+q['width']/2,q['y']+q['height']/2;dev=c.new_cdp_session(g)
    dev.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x,'y':y}]})
    dev.send('Input.dispatchTouchEvent',{'type':'touchMove','touchPoints':[{'x':x,'y':y-q['height']*.35}]})
    g.wait_for_timeout(1320)
    dev.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
    p3.locator('#act').tap(timeout=3500)
    assert p3.locator('#modal-title').inner_text()=='ユイ'
    assert p3.locator('#yui').evaluate('(im)=>im.complete&&im.naturalWidth>0')
   tap('station-return')
   assert not L('station-portal').is_visible() and g.evaluate("document.activeElement.id")=='open-station-3d'
   assert original==g.evaluate('window.fixture()') and g.evaluate('window.audit')=={'gets':0,'sets':0}
   assert g.locator('#station-stage>div').count()==0
   tap('continue-game')
   assert L('story-stage').is_visible() and L('station-doorway').is_visible()
   assert g.evaluate('window.fixture()')==original
   assert not errors and not outside,(errors,outside)
   print(json.dumps({'width':w,'height':h,'case':mode,'status':'pass','sha256':args.candidate_sha}),flush=True)
   c.close()
