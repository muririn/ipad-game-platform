"""Candidate-only rollback for the historical Station mount's emitted script."""
from base64 import b64encode
from hashlib import sha256
import re

from candidate_profile import CandidateProducer

_SETUP = """ const life=new AbortController();
 let frameId=0,draws=0;
 const listen=(target,type,fn)=>target.addEventListener(type,fn,{signal:life.signal});"""
_RESIZE = "listen(window,'resize',resize);const watcher=new ResizeObserver(resize);watcher.observe(host);resize();"
_DISPOSE = " return ()=>{life.abort();watcher.disconnect();cancelAnimationFrame(frameId);clear();};"
_MOUNT = re.compile(r'(<script id="station-mount">)([\s\S]*?)(</script>)')


def _once(source, old, new):
    if source.count(old) != 1:
        raise ValueError("candidate Station mount anchor mismatch")
    return source.replace(old, new, 1)


def _csp_token(source):
    return "'sha256-" + b64encode(sha256(source.encode("utf-8")).digest()).decode("ascii") + "'"


def rollback_candidate_mount(recovery: bytes) -> bytes:
    text = recovery.decode("utf-8")
    found = list(_MOUNT.finditer(text))
    if len(found) != 1:
        raise ValueError("candidate requires one Station mount script")
    match = found[0]
    old = match[2]
    offsets = [old.find(anchor) for anchor in (_SETUP, _RESIZE, _DISPOSE)]
    if sorted(set(offsets)) != offsets or offsets[0] < 0:
        raise ValueError("candidate Station mount anchor order mismatch")
    script = _once(old, _SETUP, """ const life=new AbortController();
 let frameId=null,draws=0,watcher=null,disposed=false;
 const listen=(target,type,fn)=>target.addEventListener(type,fn,{signal:life.signal});
 function rollback(){
  if(disposed)return false;
  disposed=true;
  try{life.abort();}
  finally{try{watcher?.disconnect();}finally{if(frameId!==null)cancelAnimationFrame(frameId);}}
  return true;
 }
 try{""")
    script = _once(script, _RESIZE,
                   "listen(window,'resize',resize);watcher=new ResizeObserver(()=>{if(!life.signal.aborted)resize();});watcher.observe(host);resize();")
    script = _once(script, "el('modal').addEventListener('keydown',", "listen(el('modal'),'keydown',")
    script = _once(script, _DISPOSE, """ return ()=>{if(rollback())clear();};
 }catch(error){
  try{rollback();}catch{/* Report the original initialization failure. */}
  throw error;
 }""")
    # Bind the replacement to the producer's existing script token; final CSP
    # and all stage bytes are independently pinned by compose_candidate.
    text = _once(text, _csp_token(old), _csp_token(script))
    return _once(text, match[0], match[1] + script + match[3]).encode("utf-8")


def with_mount_rollback(producer: CandidateProducer) -> CandidateProducer:
    """Wrap only a caller-selected candidate producer; register no profile."""
    def recover(baseline, station, portraits):
        return rollback_candidate_mount(producer.recover(baseline, station, portraits))

    return CandidateProducer(producer.name, producer.standalone, recover)
