import {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Breakout} from '../../src/Breakout';
import {feedback, notes, type Snapshot} from './feedback';
import '../../src/style.css';
import './shelf.css';
import {trialDeadline} from './trial';
function Practice() {
 const [muted,setMuted]=useState(false);
 const [face,setFace]=useState<'hit'|'miss'|'clear'|null>(null);
 const sound=useRef<{context:AudioContext; master:GainNode}|null>(null);
 const timer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const last=useRef<Snapshot>({score:0,lives:3,status:'playing'});
 useEffect(()=>()=>{if(timer.current!==null) clearTimeout(timer.current);void sound.current?.context.close().catch(()=>{});},[]);
 const unlock=()=>{
  try {
   if(!sound.current){const context=new AudioContext();const master=context.createGain();master.gain.value=muted?0:0.45;master.connect(context.destination);sound.current={context,master};}
   if(sound.current.context.state!=='running') void sound.current.context.resume().catch(()=>{});
  } catch {/* Audio is optional. */}
 };
 const update=(snapshot:Snapshot)=>{
  const event=feedback(last.current,snapshot);
  last.current={score:snapshot.score,lives:snapshot.lives,status:snapshot.status};
  if(!event)return;
  setFace(event); if(timer.current!==null) clearTimeout(timer.current); timer.current=setTimeout(()=>setFace(null),event==='clear'?1200:350);
  if(muted||!sound.current||sound.current.context.state!=='running') return;
  const {context,master}=sound.current;
  for (const [i,note] of notes[event].entries()) {
   const start=context.currentTime+i*0.08;const osc=context.createOscillator();const envelope=context.createGain();
   osc.frequency.value=note;envelope.gain.setValueAtTime(0,start);envelope.gain.linearRampToValueAtTime(0.12,start+0.01);envelope.gain.exponentialRampToValueAtTime(0.001,start+0.11);osc.connect(envelope).connect(master);
   osc.onended=()=>{osc.disconnect();envelope.disconnect();};osc.start(start);osc.stop(start+0.12);
  }
 };
 return <div onClickCapture={unlock}><h1>ブロック崩し・練習</h1><p>ログイン不要の練習モードです。記録の保存・ランキング登録はありません。</p><svg role="img" aria-label="まるいマスコット、ポン" width="72" height="72" viewBox="0 0 72 72"><circle cx="36" cy="36" r="31" fill={face==='miss'?'#fca5a5':face==='clear'?'#fde68a':'#a5f3fc'}/><circle cx="25" cy="31" r="3" fill="#101a2c"/><circle cx="47" cy="31" r="3" fill="#101a2c"/><path d={face==='miss'?'M28 46 Q36 36 44 46':'M28 41 Q36 51 44 41'} fill="none" stroke="#101a2c" strokeWidth="3" strokeLinecap="round"/><circle cx="19" cy="40" r="3" fill="#f472b6"/><circle cx="53" cy="40" r="3" fill="#f472b6"/></svg><div><button type="button" aria-pressed={muted} onClick={()=>{if(sound.current)sound.current.master.gain.value=muted?0.45:0;setMuted(!muted);}}>ミュート {muted?'オン':'オフ'}</button></div><Breakout onPracticeFrame={update}/></div>;
}
function TrialShelf() {
 const [playing,setPlaying]=useState(false);
 const cartridge=useRef<HTMLButtonElement>(null);
 const back=useRef<HTMLButtonElement>(null);
 const userNavigated=useRef(false);
 useEffect(()=>{
  if(userNavigated.current)(playing?back:cartridge).current?.focus();
 },[playing]);
 const navigate=(next:boolean)=>{userNavigated.current=true;setPlaying(next);};
 if(playing)return <><button className="trial-return" type="button" ref={back} onClick={()=>navigate(false)}>← カセット棚に戻る</button><Practice /></>;
 return <section className="trial-shelf" aria-labelledby="trial-shelf-title">
  <h1 id="trial-shelf-title">カセット棚</h1>
  <p>試遊できるカセットを選んでください。</p>
  <ul>
   <li><button className="trial-cartridge" type="button" ref={cartridge} onClick={()=>navigate(true)}>ブロック崩し<small>遊べます</small></button></li>
   <li><button className="trial-cartridge" type="button" disabled>音ゲー<small>準備中</small></button></li>
   <li><button className="trial-cartridge" type="button" disabled>ホタル採集<small>準備中</small></button></li>
  </ul>
 </section>;
}
const root=createRoot(document.querySelector('#root')!);
const deadline=trialDeadline(location.search);
let timer:ReturnType<typeof setTimeout>|undefined;
function checkExpiry(){
 clearTimeout(timer);
 if(Date.now()>=deadline){
  window.removeEventListener('focus',checkExpiry,true);
  window.removeEventListener('pageshow',checkExpiry,true);
  document.removeEventListener('visibilitychange',checkExpiry,true);
  root.unmount();
  const end=document.createElement('p');
  end.textContent='試遊期間は終了しました。';
  end.setAttribute('role','status');
  document.querySelector('#root')!.append(end);
 } else if(Number.isFinite(deadline)){
  timer=setTimeout(checkExpiry,Math.min(2147483647,deadline-Date.now()));
 }
}
if(Date.now()<deadline)root.render(import.meta.env.VITE_BREAKOUT_EMBEDDED === "1" ? <Practice /> : <TrialShelf />);
if(Number.isFinite(deadline)){
 window.addEventListener('focus',checkExpiry,true);
 window.addEventListener('pageshow',checkExpiry,true);
 document.addEventListener('visibilitychange',checkExpiry,true);
 checkExpiry();
}
