import {useEffect,useState} from 'react';
import {platformTitle} from './platform';
import {Breakout} from './Breakout';
import {LocalIncidentProbe} from './LocalIncidentProbe';
import {localApiEnabled,localGameApi} from './local-client';
import type {BrowserAuth, BrowserAuthState} from './auth/browser-auth';

export function App({auth}: {auth?: BrowserAuth}) {
  const [state,setState] = useState<BrowserAuthState>(()=>auth?.state() ?? 'unavailable');
  const [starting,setStarting] = useState(false);
  useEffect(()=>{
    if (!auth) return;
    const update = () => setState(auth.state());
    const timer = window.setInterval(update,1000);
    void auth.completion?.then(update);
    document.addEventListener('visibilitychange',update);
    window.addEventListener('pageshow',update);
    window.addEventListener('pagehide',update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange',update);
      window.removeEventListener('pageshow',update);
      window.removeEventListener('pagehide',update);
    };
  },[auth]);
  return <main>
    <h1>{platformTitle}</h1>
    {localApiEnabled ? <>
      <h2>ブロック崩し</h2><Breakout api={localGameApi}/>
      <LocalIncidentProbe />
      <p>ローカル開発用です。保存と順位表はサーバープロセスの再起動で消えます。</p>
    </> : state === 'authenticated' && auth ? <>
      <button type="button" onClick={()=>{auth.signOut();setState(auth.state());}}>ログアウト</button>
      <h2>ブロック崩し</h2><Breakout api={auth.api}/>
    </> : <>
      <p role="status">{state === 'unavailable' ? 'ログインはまだ利用できません。' :
        state === 'pending' ? 'ログインを確認しています…' :
        state === 'loginFailed' ? 'ログインを確認できませんでした。もう一度お試しください。' :
        state === 'sessionEnded' ? 'ログインし直して「保存を復元」を押してください。保存結果を確認できなかった進行は、復元できない場合があります。' : '招待されたアカウントでログインしてください。'}</p>
      {auth && <button type="button" disabled={starting || state === 'pending'} onClick={()=>{
        setStarting(true);
        void auth.signIn().then(()=>{setStarting(false);setState(auth.state());});
      }}>ログイン</button>}
    </>}
  </main>;
}
