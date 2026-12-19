import {useEffect,useRef,useState} from 'react';
import {platformTitle} from './platform';
import {CartridgeShelf} from './CartridgeShelf';
import {PrivateHomeTour} from './PrivateHomeTour';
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
  const [game,setGame] = useState<'shelf'|'breakout'>('shelf');
  const [opened,setOpened] = useState(false);
  const restoreFocus = useRef(false);
  const shelf = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if (!restoreFocus.current) return;
    restoreFocus.current = false;
    if (game === 'shelf') shelf.current?.querySelector('button')?.focus();
    else back.current?.focus();
  },[game]);
  const api = localApiEnabled ? localGameApi : state === 'authenticated' ? auth?.api : undefined;
  const playing = Boolean(api) && game === 'breakout';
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
        state === 'sessionEnded' ? 'ログインし直して「保存を復元」を押してください。保存結果を確認できなかった進行は、復元できない場合があります。' : '招待されたアカウントでログインしてください。'}</p>
      {auth && <button type="button" disabled={starting || state === 'pending'} onClick={()=>{
        setStarting(true);
        void auth.signIn().then(()=>{setStarting(false);setState(auth.state());});
      }}>ログイン</button>}
      {auth && ['pending','loginFailed','loginExpired','loginCancelled','loginTimedOut'].includes(state) &&
        <button type="button" onClick={()=>{auth.returnToShelf();setState(auth.state());}}>カセット棚へ戻る</button>}

    </>}
    <div ref={shelf} hidden={playing}>
      {!localApiEnabled && !playing && state === 'authenticated' && auth && <PrivateHomeTour auth={auth}/>}
      <CartridgeShelf playable={Boolean(api)} onLaunch={()=>{restoreFocus.current=true;setOpened(true);setGame('breakout');}}/>
    </div>
    {api && opened && <div hidden={!playing}>
      <button ref={back} type="button" onClick={()=>{restoreFocus.current=true;setGame('shelf');}}>カセット棚へ戻る</button>
      <h2>ブロック崩し</h2>
      <Breakout api={api} suspended={!playing}/>
    </div>}
    {localApiEnabled && <LocalIncidentProbe />}
  </main>;
}
