import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import type {BrowserAuth} from './auth/browser-auth';
export function PrivateHomeTour({auth}: {auth: NonNullable<BrowserAuth>}) {
  const [entry,setEntry] = useState<{auth:NonNullable<BrowserAuth>;url:string}|null>(null);
  const section = useRef<HTMLElement>(null);
  useEffect(()=>{
    let generation=0;
    let retired=false;
    const clear = () => {
      generation++;
      section.current?.setAttribute('hidden','');
      setEntry(null);
    };
    const refresh = () => {
      clear();
      if (retired || document.hidden || auth.state()!=='authenticated') return;
      const current=generation;
      void auth.api.getPrivateHomeTour().then(url=>{
        if (url && !retired && current===generation && !document.hidden && auth.state()==='authenticated' && !auth.sessionSignal.aborted) setEntry({auth,url});
      });
    };
    const onVisibility = () => { if (document.hidden) clear(); else refresh(); };
    auth.sessionSignal.addEventListener('abort',clear);
    window.addEventListener('pagehide',clear);
    window.addEventListener('pageshow',refresh);
    document.addEventListener('visibilitychange',onVisibility);
    refresh();
    return ()=>{
      retired=true;
      auth.sessionSignal.removeEventListener('abort',clear);
      window.removeEventListener('pagehide',clear);
      window.removeEventListener('pageshow',refresh);
      document.removeEventListener('visibilitychange',onVisibility);
    };
  },[auth]);
  const url=entry?.auth===auth && !auth.sessionSignal.aborted ? entry.url : null;
  useLayoutEffect(()=>{
    if (section.current) section.current.hidden=!url;
  },[entry,url]);
  return <section ref={section} aria-label="本人限定ツール" hidden={!url}>
    {url && <><h2>本人限定ツール</h2>
      <a href={url} target="_blank" rel="noopener noreferrer">住まいの3D内覧を開く（別タブ）</a></>}
  </section>;
}
