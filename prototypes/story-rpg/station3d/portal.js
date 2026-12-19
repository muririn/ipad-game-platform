(()=>{
 'use strict';
 const el=id=>document.getElementById(id);
 const open=el('open-station-3d'),portal=el('station-portal'),stage=el('station-stage'),back=el('station-return');
 const status=el('boot-192-status'),copy=el('boot-192-status-copy'),retry=el('station-retry');
 let generation=0,timer=null,dispose=null;
 function disarm(){if(timer!==null){clearTimeout(timer);timer=null;}}
 function release(){disarm();const f=dispose;dispose=null;try{f?.();}catch{}stage.replaceChildren();}
 function clear(){++generation;release();}
 function fail(g,reason){
  if(g!==generation||!portal.open)return;
  ++generation;release();
  const note={
   missing:' M1（読み込み未完了）',
   deadline:' T1（表示待ち）',
   initial:' I1（初期化）',
   runtime:' R1（表示中）',
  }[reason];
  copy.textContent=(reason==='runtime'?'3D画面が途中で停止しました。駅の試遊は最初から再開します。本編の記録は変更していません。':'3D画面を表示できませんでした。本編の記録は変更していません。')+note;
  status.hidden=false;retry.hidden=false;
  if(document.activeElement!==back)retry.focus({preventScroll:true});
 }
 function boot(){
  clear();const g=generation,host=document.createElement('div');
  stage.append(host);
  copy.textContent='3Dの駅を準備しています。';
  status.hidden=false;retry.hidden=true;
  // Install deadline before potentially calling the renderer. Only manual retry.
  const missing=typeof window.mountStation192!=='function';
  timer=setTimeout(()=>fail(g,missing?'missing':'deadline'),4000);
  if(missing)return;
  try{
   const cleanup=window.mountStation192(host,()=>{
    if(g!==generation||!portal.open)return;
    disarm();status.hidden=true;
   },()=>fail(g,'runtime'));
   if(g===generation)dispose=cleanup;else cleanup?.();
  }catch{fail(g,'initial');}
 }
 function exit(){clear();if(portal.open)portal.close();open.focus({preventScroll:true});}
 open.addEventListener('click',()=>{if(portal.open)return;portal.showModal();back.focus({preventScroll:true});boot();});
 back.addEventListener('click',exit);
 portal.addEventListener('cancel',e=>{e.preventDefault();exit();});
 portal.addEventListener('close',()=>{if(!portal.open){clear();open.focus({preventScroll:true});}});
 retry.addEventListener('click',()=>{if(!portal.open||retry.hidden)return;back.focus({preventScroll:true});boot();});
})();
