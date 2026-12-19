#!/usr/bin/env python3
"""Compose the audited optional station overlay without redistributing v46 art or site bytes."""
import argparse
from pathlib import Path
from hashlib import sha256
import base64,json,re

d=Path(__file__).resolve().parent
V46='6c3bcd5d39a0e23e0a710d2f58e7ae8cf0d2f43a398dc6606861ecb06d85edfa'
STATION = '8a65d419dc5e28788bafbf0dc75012caa7b7bf1b8aeccd57d5c306b64f113c23'
RECOVERY = '57b2ad24011328bc16516a40da0349e22119c2d37c7299d211c85830ec146239'
OVERLAY = '23539439677d9057a89a1bc01b2e53222b9a113d954414f55d1ddc51384abec3'

def pin(actual,expected,description):
    if sha256(actual).hexdigest()!=expected:
        raise ValueError(description + ' digest mismatch')
    return actual

PORTRAITS = {
    'normal': ('yui-neutral.webp', '55e6054fe6bdf8658fa241c47d4e6026632d0342748590f65cca3e315325ecb1'),
    'happy': ('yui-warm.webp', 'd8bebeef42fdef56425086fdc0ed854ace672c42b470108667f767e3f76c5bc8'),
    'worried': ('yui-worried.webp', 'f059d9d7b15272bb038bcc8eb4362f4d1c9a3a67899b5f916bda169ed66c9377'),
}

def portraits():
    assets=d/'assets'
    return {m:'data:image/webp;base64,'+base64.b64encode(pin((assets/f).read_bytes(),h,f)).decode()
            for m,(f,h) in PORTRAITS.items()}

def standalone(old):
    art=portraits()
    def token(s):return "'sha256-"+base64.b64encode(sha256(s.encode()).digest()).decode()+"'"
    shell=(d/'template.html').read_text(encoding='utf-8')
    js=(d/'game.js').read_text(encoding='utf-8')
    css=(d/'style.css').read_text(encoding='utf-8')
    attrs=' '.join(f'data-{m}="{uri}"' for m,uri in art.items())
    shell=shell.replace('id="yui"', 'id="yui" '+attrs)
    return shell.replace('@SCRIPT@',js).replace('@STYLE@',css).replace('@CSS@',token(css)).replace('@JS@',token(js)).replace('@YUI@',art['normal'])

def recover(s,g):
    auto=re.search(r'<body>(.*?)<script>',g,re.S).group(1)
    auto, count=re.subn(r' (?:src|data-(?:normal|happy|worried))="data:image/webp;base64,[A-Za-z0-9+/=]+"','',auto)
    assert count==4
    assert 'id="yui"' in auto and 'data:image' not in auto
    css=re.search(r'<style>(.*?)</style>',g,re.S).group(1)
    css=css.replace(':root{',':host{display:block;position:relative;width:100%;height:100%;').replace('main{position:fixed;','main{position:absolute;')
    js=re.search(r'<script>(.*?)</script>',g,re.S).group(1)
    def swap(text,a,b):
     assert text.count(a)==1,(a,text.count(a));return text.replace(a,b)
    js=swap(js,"const el=id=>document.getElementById(id);","const el=id=>shadow.getElementById(id);")
    js=js.replace('document.activeElement','shadow.activeElement')
    js=swap(js,"document.contains(returnFocus)","shadow.contains(returnFocus)")
    js=swap(js,"\naddEventListener('resize',resize);resize();","listen(window,'resize',resize);const watcher=new ResizeObserver(resize);watcher.observe(host);resize();")
    js=swap(js,"\naddEventListener('keydown',","listen(window,'keydown',")
    js=swap(js,"\naddEventListener('keyup',e=>pressed.delete(e.key));addEventListener('blur',clear);document.addEventListener('visibilitychange',clear);","listen(window,'keyup',e=>pressed.delete(e.key));listen(window,'blur',clear);listen(document,'visibilitychange',clear);")
    js=swap(js," render(now);requestAnimationFrame(tick);"," try{render(now);}catch(error){if(draws<2)throw error;failed();return;}if(draws<2){const box=canvas.getBoundingClientRect();const visible=ctx&&W>0&&H>0&&box.width>0&&box.height>0&&document.visibilityState!=='hidden'&&getComputedStyle(canvas).visibility==='visible'&&(!canvas.checkVisibility||canvas.checkVisibility({opacityProperty:true,visibilityProperty:true}));if(visible){if(++draws===2)ready();}else draws=0;}if(!life.signal.aborted)frameId=requestAnimationFrame(tick);")
    js=swap(js,"if(ctx)requestAnimationFrame(tick);","if(ctx)frameId=requestAnimationFrame(tick);")
    newjs="""(function(){
'use strict';
window.mountStation192=(host,ready,failed)=>{
 const shadow=host.attachShadow({mode:'open'}), child=document.getElementById('station-shadow-asset');
 shadow.append(child.content.cloneNode(true));
 const yuiAssets="""+json.dumps(portraits(),separators=(",",":"))+""";
 const yuiImage=shadow.getElementById('yui');
 Object.assign(yuiImage.dataset,yuiAssets);
 yuiImage.src=yuiAssets.normal;
 const life=new AbortController();
 let frameId=0,draws=0;
 const listen=(target,type,fn)=>target.addEventListener(type,fn,{signal:life.signal});
"""+js+"""
 return ()=>{life.abort();watcher.disconnect();cancelAnimationFrame(frameId);clear();};
};
})();
"""
    outer_shell=(d/'portal.html').read_text()
    s=swap(s,'<button id="confirm-new"', '<button id="open-station-3d" type="button">3Dの駅を試す</button><button id="confirm-new"')
    s=swap(s,'</main>','</main>'+outer_shell+'<template id="station-shadow-asset"><style>'+css+'</style>'+auto+'</template>')
    s=s.replace('</style>','</style><style>'+ (d/'portal.css').read_text()+'</style>',1)
    s=swap(s,'</body>','<script id="station-mount">'+newjs+'</script><script id="station-watchdog">'+(d/'portal.js').read_text()+'</script></body>')
    for tag in ('script','style'):
     pins=[]
     for code in re.findall(r'<'+tag+r'(?:\s[^>]*)?>(.*?)</'+tag+r'>',s,re.S):
      pin="'sha256-"+base64.b64encode(sha256(code.encode()).digest()).decode()+"'"
      if pin not in pins:pins.append(pin)
     s=re.sub(tag+r'-src [^;]+;',lambda _:tag+'-src '+' '.join(pins)+';',s,count=1)
    return s

def defend(s):
    def rep(a,b):
     nonlocal s
     assert s.count(a)==1,a
     s=s.replace(a,b)
    rep('記録を残したまま新しく始める</button></div></section>',
        '記録を残したまま新しく始める</button></div><p id="station-launch-note" tabindex="-1" role="status" aria-live="polite" hidden></p></section>')
    rep("const status=el('boot-192-status'),copy=el('boot-192-status-copy'),retry=el('station-retry');",
        "const status=el('boot-192-status'),copy=el('boot-192-status-copy'),retry=el('station-retry'),launchNote=el('station-launch-note');")
    rep(""" function exit(){clear();if(portal.open)portal.close();open.focus({preventScroll:true});}
 open.addEventListener('click',()=>{if(portal.open)return;portal.showModal();back.focus({preventScroll:true});boot();});""", """ function closeParent(){
  if(!portal.open&&!portal.hasAttribute('open'))return;
  try{if(typeof portal.close==='function')portal.close();}catch{}
  if(portal.open||portal.hasAttribute('open'))portal.removeAttribute('open');
 }
 function exit(){clear();closeParent();open.focus({preventScroll:true});}
 function cannotOpen(){
  clear();closeParent();
  launchNote.textContent='この画面では3D試遊を開けません。本編の「続きから」または「最初から始める」は使えます。記録は変更していません。';
  launchNote.hidden=false;launchNote.focus({preventScroll:true});
 }
 open.addEventListener('click',()=>{
  if(portal.open||portal.hasAttribute('open'))return;
  launchNote.hidden=true;
  try{
   if(typeof portal.showModal!=='function'){cannotOpen();return;}
   portal.showModal();
   if(!portal.open){cannotOpen();return;}
  }catch{cannotOpen();return;}
  back.focus({preventScroll:true});boot();
 });""")
    rep("portal.addEventListener('close',()=>{if(!portal.open){clear();open.focus({preventScroll:true});}});",
        "portal.addEventListener('close',()=>{if(!portal.open){clear();(launchNote.hidden?open:launchNote).focus({preventScroll:true});}});")
    pins=[]
    for code in re.findall(r'<script(?:\s[^>]*)?>(.*?)</script>',s,re.S):
     p="'sha256-"+base64.b64encode(sha256(code.encode()).digest()).decode()+"'"
     if p not in pins:pins.append(p)
    s=re.sub(r'script-src [^;]+;',lambda _:'script-src '+' '.join(pins)+';',s,count=1)
    return s

def compose(baseline):
    source=pin(baseline,V46,'v46 input').decode('utf-8')
    station=standalone(source)
    pin(station.encode(),STATION,'standalone source')
    combined=recover(source,station)
    pin(combined.encode(),RECOVERY,'recoverable overlay')
    final=defend(combined).encode()
    return pin(final,OVERLAY,'defensive overlay')

def git_root_for(source_dir):
    for root in source_dir.parents:
        marker=root/'.git'
        if marker.is_file():
            # Linked worktrees and submodules point to external metadata. If the
            # pointer is inaccessible, conservatively refuse output inside.
            return root
        if marker.is_dir() and (marker/'HEAD').is_file():
            return root
    return None

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--v46',type=Path,help='authorized exact UTF-8 HTML export; never commit')
    parser.add_argument('--out',type=Path,help='new generated file outside this source directory')
    parser.add_argument('--check-standalone',action='store_true',help='check local source against the pinned standalone without creating output')
    args=parser.parse_args()
    if args.check_standalone:
        if args.v46 is not None or args.out is not None:
            parser.error('--check-standalone cannot be combined with --v46 or --out')
        actual=sha256(standalone(None).encode()).hexdigest()
        print('standalone expected',STATION,'actual',actual)
        raise SystemExit(0 if actual==STATION else 1)
    if args.v46 is None or args.out is None:
        parser.error('--v46 and --out are required when composing output')
    origin=args.v46.resolve()
    target=args.out.resolve()
    git_root=git_root_for(d)
    if target==origin or d in target.parents or (git_root is not None and git_root in target.parents) or not args.out.parent.is_dir():
        parser.error('output must be a new file outside the source directory and Git worktree')
    result=compose(origin.read_bytes())
    with target.open('xb') as writer:
        writer.write(result)
    print('output SHA256',sha256(result).hexdigest(),'bytes',len(result))

if __name__=='__main__': main()
