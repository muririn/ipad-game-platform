#!/usr/bin/env python3
"""Compose the audited optional station overlay without redistributing v46 art or site bytes."""
import argparse
from pathlib import Path
from hashlib import sha256
import base64,json,re

d=Path(__file__).resolve().parent
V46='6c3bcd5d39a0e23e0a710d2f58e7ae8cf0d2f43a398dc6606861ecb06d85edfa'
STATION='e26563da51acbb8dce39cd307a4d3771ca89875d98cb4ef13c177902d18af9ab'
RECOVERY='6dd0b062b965b536a07ff0b3ca53e3b6fc3d7e8cc8ccdc5ae1510871cd28f914'
OVERLAY='77c8e8751e95ef5d87158cd417e2518f3645e7290ad02335886f3a23cd0bd9dd'

def pin(actual,expected,description):
    if sha256(actual).hexdigest()!=expected:
        raise ValueError(description + ' digest mismatch')
    return actual

def standalone(old):
    source=re.search(r'const nagiSheet=(.+);',old)
    if not source:raise ValueError('Expected pinned v46 embedded portrait')
    warm=json.loads(source.group(1))
    if not warm.startswith('data:image/'):raise ValueError('Expected embedded portrait only')
    def token(s):return "'sha256-"+base64.b64encode(sha256(s.encode()).digest()).decode()+"'"
    shell=(d/'template.html').read_text(encoding='utf-8')
    js=(d/'game.js').read_text(encoding='utf-8')
    css=(d/'style.css').read_text(encoding='utf-8')
    return shell.replace('@SCRIPT@',js).replace('@STYLE@',css).replace('@CSS@',token(css)).replace('@JS@',token(js)).replace('@YUI@',warm)

def recover(s,g):
    auto=re.search(r'<body>(.*?)<script>',g,re.S).group(1)
    auto=re.sub(r' src="data:image/png;base64,[^"]+"','',auto,count=1)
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
    js=swap(js," render(now);requestAnimationFrame(tick);"," render(now);if(ctx&&W>0&&H>0&&++draws===2)ready();if(!life.signal.aborted)frameId=requestAnimationFrame(tick);")
    js=swap(js,"if(ctx)requestAnimationFrame(tick);","if(ctx)frameId=requestAnimationFrame(tick);")
    newjs="""(function(){
'use strict';
window.mountStation192=(host,ready)=>{
 const shadow=host.attachShadow({mode:'open'}), child=document.getElementById('station-shadow-asset');
 shadow.append(child.content.cloneNode(true));
 shadow.getElementById('yui').src=nagiSheet;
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
    parser.add_argument('--v46',required=True,type=Path,help='authorized exact UTF-8 HTML export; never commit')
    parser.add_argument('--out',required=True,type=Path,help='new generated file outside this source directory')
    args=parser.parse_args()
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
