import {useEffect,useState} from 'react';
import {platformTitle} from './platform';
import {CartridgeShelf} from './CartridgeShelf';
import {PrivateHomeTour} from './PrivateHomeTour';
import {LocalIncidentProbe} from './LocalIncidentProbe';
import {localApiEnabled} from './local-client';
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
      <p>ローカル開発用です。保存と順位表はサーバープロセスの再起動で消えます。</p>
    </> : state === 'authenticated' && auth ? <>
      <button type="button" onClick={()=>{auth.signOut();setState(auth.state());}}>ログアウト</button>
    </> : <>
      <p role="status">{state === 'unavailable' ? 'ログインはまだ利用できません。' :
        state === 'pending' ? 'ログインを確認しています…' :
        state === 'loginExpired' ? 'ログイン操作の期限が切れました。もう一度ログインしてください。' :
        state === 'loginCancelled' ? 'ログインを取り消しました。' :
        state === 'loginTimedOut' ? 'ログインの確認に時間がかかっています。もう一度お試しください。' :
        state === 'loginFailed' ? 'ログインを確認できませんでした。もう一度お試しください。' :
        state === 'sessionEnded' ? 'セッションが終了しました。もう一度ログインしてください。' : '招待されたアカウントでログインしてください。'}</p>
      {auth && <button type="button" disabled={starting || state === 'pending'} onClick={()=>{
        setStarting(true);
        void auth.signIn().then(()=>{setStarting(false);setState(auth.state());});
      }}>ログイン</button>}
      {auth && ['pending','loginFailed','loginExpired','loginCancelled','loginTimedOut'].includes(state) &&
        <button type="button" onClick={()=>{auth.returnToShelf();setState(auth.state());}}>カセット棚へ戻る</button>}

    </>}
    {!localApiEnabled && state === 'authenticated' && auth && <PrivateHomeTour auth={auth}/>}
    <CartridgeShelf/>
    {localApiEnabled && <LocalIncidentProbe />}
  </main>;
}
