import {createFinale} from './finale.mjs';
const el=id=>document.getElementById(id),canvas=el('view'),pad=el('pad'),act=el('act');
const v=(x,y,z)=>[x,y,z],add=(a,b)=>a.map((s,i)=>s+b[i]),sub=(a,b)=>a.map((s,i)=>s-b[i]),mul=(a,n)=>a.map(s=>s*n),dot=(a,b)=>a.reduce((t,s,i)=>t+s*b[i],0),cross=(a,b)=>v(a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]),unit=a=>mul(a,1/(Math.hypot(...a)||1)),clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const region=(view,px,geometry,W,H,halfMin=22)=>{
 const q=geometry.map(view);if(q.some(p=>!p.every(Number.isFinite)||p[2]<.22))return null;
 const projected=q.map(px);if(projected.some(p=>!p.every(Number.isFinite)))return null;
 const bounds=i=>{const values=projected.map(p=>p[i]),lo=Math.min(...values),hi=Math.max(...values),mid=(lo+hi)/2,half=Math.max(halfMin,(hi-lo)/2);return [mid-half,mid+half]};
 const [left,right]=bounds(0),[top,bottom]=bounds(1);
 if(left<0||top<0||right>W||bottom>H)return null;
 return{left,top,right,bottom}
};
const contains=(a,x,y)=>!!a&&Number.isFinite(x)&&Number.isFinite(y)&&x>=a.left&&x<=a.right&&y>=a.top&&y<=a.bottom;
const clipCap={x:-1.10,y:1.26,z:7,w:.15,h:.075,d:.13};
const seatTop={x:-.97,y:.80,z:7.45,w:.66,h:.15,d:.66};
const boxCorners=({x,y,z,w,h,d})=>
 [x-w/2,x+w/2].flatMap(a=>[y,y+h].flatMap(b=>[z-d/2,z+d/2].map(c=>[a,b,c])));
const geometry={clip:boxCorners(clipCap),seat:boxCorners(seatTop)};
const clipSolid=boxCorners({...clipCap,y:1.17,h:.165});
const anchor={door:[0,-.18],clip:[-.95,7],seat:[-.95,7.45]};
let ctx=null,W=0,H=0,current=0,raf=0,pid=null,axis=[0,0],tap=null,hits=[],dirty=true,err=false,talk=false,story;
try{story=createFinale(localStorage);}catch{story=createFinale(null);}
const restored=story.snapshot().phase!=='carrying';
const seated=story.snapshot().phase==='revealed';
if(restored)el('notice').textContent=seated?'窓にかせまるの帽子が映っている。':'手紙は窓際の席に置いてある。';
let door=restored, x=seated?-.93:restored?-.26:0,z=seated?7.42:restored?7.2:-3.1;
function yAt(z){return z>=0?.48:Math.max(0,Math.floor((z+2.5)/.76)*.16);}
function resize(){
 if(!ctx)return;
 tap=null;
 if(press)press.blocked=true; // Layout changed after the user's down event.
 W=canvas.clientWidth;H=canvas.clientHeight;
 const d=Math.min(1.55,devicePixelRatio||1);
 canvas.width=Math.round(W*d);canvas.height=Math.round(H*d);ctx.setTransform(d,0,0,d,0,0);hits=[];dirty=true;status();
}
function render(){
 const state=story.snapshot(),bg=ctx.createLinearGradient(0,0,0,H);
 bg.addColorStop(0,'#242844');bg.addColorStop(1,'#616077');ctx.fillStyle=bg;ctx.fillRect(0,0,W,H);
 for(let i=0;i<44;i++){ctx.fillStyle=i%4?'#9e98b3':'#ffdeb0';ctx.fillRect((i*233+33)%W,(i*139+21)%(H*.59),i%7?1:2,1);}
 const fixedWindow=z>6.6;
 const camera=fixedWindow?v(2.02,3.45,.52):v(2.85+x*.53,3.7,z-6.1);
 const toward=fixedWindow?v(-.05,1.01,7.5):v(x*.45,.95,z+2.8);
 const f=unit(sub(toward,camera)),r=unit(cross(v(0,1,0),f)),u=cross(f,r),lens=Math.min(W*1.17,H*.91);
 const view=p=>{const q=sub(p,camera);return [dot(q,r),dot(q,u),dot(q,f)];}, px=p=>[W*.49+lens*p[0]/p[2],H*.49-lens*p[1]/p[2]];
 const shapes=[];
 function poly(pts,col,bias=0){
  const source=pts.map(view),q=[];
  for(let i=0;i<source.length;i++){const a=source[i],b=source[(i+1)%source.length];if(a[2]>.17)q.push(a);if((a[2]>.17)!==(b[2]>.17))q.push(add(a,mul(sub(b,a),(.17-a[2])/(b[2]-a[2]))));}
  if(q.length>=3)shapes.push([q.reduce((s,p)=>s+p[2],0)/q.length+bias,q.map(px),col]);
 }
 function ground(a,b,c,d,y,col,depth=0){poly([v(a,y,c),v(b,y,c),v(b,y,d),v(a,y,d)],col,depth);}
 function side(a,c,d,lo,hi,col,depth=0){poly([v(a,lo,c),v(a,lo,d),v(a,hi,d),v(a,hi,c)],col,depth);}
 function box(x,y,z,w,h,d,col){
  const a=x-w/2,b=x+w/2,c=z-d/2,e=z+d/2,q=[v(a,y,c),v(b,y,c),v(b,y+h,c),v(a,y+h,c),v(a,y,e),v(b,y,e),v(b,y+h,e),v(a,y+h,e)];
  for(const i of [[0,1,2,3],[4,5,6,7],[0,3,7,4],[1,5,6,2],[3,2,6,7]])poly(i.map(e=>q[e]),col);
 }
 ground(-13,13,-8,0,-.08,'#2f3149',12);
 for(let z=-2.5;z<0;z+=.75){const y=yAt(z+.1);box(0,y-.075,z+.36,2.75,.075,.75,'#575668');}
 for(const x of [-1.52,1.52]){box(x,0,-1.65,.09,.71,.1,'#967478');box(x,.67,-1.3,.06,.075,1.5,'#a88d7d');}
 for(let z=0;z<10;z+=.5)ground(-1.34,1.34,z,z+.51,.48,(z*2)%2?'#815e60':'#79575c',4);
 ground(-.51,.51,.05,9.98,.49,'#a07a70',3);
 // Left body of the car, with broad panes into a night mountain vista.
 side(-1.33,0,10,.49,1.18,'#554955');
 side(-1.33,0,10,2.31,2.61,'#7c5961');
 for(let j=0;j<5;j++){
  const z=.10+j*2;
  side(-1.34,z,z+.12,1.14,2.34,'#b08f86');
  side(-1.345,z+.14,z+1.97,1.19,2.30,j%2?'#4b4c68':'#494c6a',.02);
  poly([v(-1.33,1.18,z+.14),v(-1.33,1.68,z+.58),v(-1.33,1.35,z+1.30),v(-1.33,1.86,z+1.95),v(-1.33,1.18,z+1.95)],'#383c59');
  for(let k=0;k<3;k++)side(-1.324,z+.23+k*.5,z+.26+k*.5,1.99+.09*(k%2),2.02+.09*(k%2),'#c8b2aa');
  box(-1.28,1.17,z+1,.110,.05,1.9,'#ceaa92');
 }
 box(-.97,.5,.08,.65,2.48,.14,'#553c4b');box(.97,.5,.08,.65,2.48,.14,'#553c4b');
 box(0,2.88,.08,2.65,.17,.14,'#aa7775');
 if(!door){box(0,.5,.07,1.23,2.38,.16,'#745162');box(.23,1.51,-.02,.35,.12,.05,'#dcb68c');}
 for(const q of [2.18,4.05,5.91,7.45,9.11]){
  for(const c of [-.97,.94]){
   const gold=q===7.45&&c<0;
   box(c,.50,q,.62,.30,.62,'#604655');
   if(gold)box(seatTop.x,seatTop.y,seatTop.z,seatTop.w,seatTop.h,seatTop.d,'#b48170');
   else box(c,.80,q,.66,.15,.66,'#9d7478');
   box(c,.84,q+.29,.66,.62,.15,gold?'#c09179':'#83586c');
   box(c,1.45,q+.29,.66,.045,.15,'#c3978a');
  }
 }
 let placed=state.phase!=='carrying';
 box(-1.10,1.17,7.00,.14,.16,.115,'#4d333f');
 box(clipCap.x,clipCap.y,clipCap.z,clipCap.w,clipCap.h,clipCap.d,'#f7c98a');
 if(placed){box(-.89,.965,7.35,.37,.022,.26,'#fff0bf');box(-.89,.987,7.35,.065,.01,.08,'#a44952');}
 box(-1.24,2.20,7.63,.14,.11,.29,placed?'#ffd493':'#8e6973');
 if(state.reflection){
  // The same window lights up around a recognizable hat/body reflection.
  side(-1.315,7.38,7.92,1.34,1.75,'#d2ba99');
  side(-1.309,7.35,7.98,1.72,1.81,'#ffe1a6');
  side(-1.309,7.49,7.83,1.79,1.98,'#dab99b');
 }
 const y=yAt(z), hs=state.phase==='revealed'?.31:0;
 box(x,y,z,.27,.35-hs*.6,.24,'#393951');box(x,y+.31-hs*.6,z,.40,.50,.31,'#607e96');
 box(x,y+.80-hs,z,.36,.31,.34,'#cfab99');box(x,y+1.06-hs,z,.39,.21,.36,'#423445');box(x,y+.77-hs,z,.40,.095,.33,'#a26465');
 shapes.sort((a,b)=>b[0]-a[0]);
 for(const [,q,c] of shapes){ctx.fillStyle=c;ctx.beginPath();q.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));ctx.closePath();ctx.fill();}
 if(state.reflection){
  const q=view(v(-1.31,1.94,7.59));
  if(q[2]>.17){
   const [a,b]=px(q);
   // Small stylized reflection pinned to actual window coordinate.
   ctx.fillStyle='#ffe3b3';ctx.globalAlpha=.78;ctx.fillRect(a-10,b-4,20,3);
   ctx.fillRect(a-5,b-11,10,7);
   ctx.fillStyle='#ebc9a8';ctx.beginPath();ctx.ellipse(a,b+4,7,6,0,0,Math.PI*2);ctx.fill();
   ctx.fillStyle='#edc7b8';ctx.beginPath();ctx.ellipse(a,b+13,7,4,0,0,Math.PI*2);ctx.fill();
   ctx.fillStyle='#664659';ctx.fillRect(a-4,b+3,2,2);ctx.fillRect(a+2,b+3,2,2);
   ctx.globalAlpha=1;
  }
 }
 hits=[];
 const marks=door?(state.phase==='carrying'?[['clip',1.64,'手紙留め']]:state.phase==='placed'?[['seat',.80,'窓際の席']]:[]):[['door',1.61,'車両の扉']];
 for(const [key,y,label] of marks){
  const [ax,az]=anchor[key],p=view(v(ax,y,az));if(p[2]<.22)continue;
  const [a,b]=px(p);if(a<28||a>W-28||b<45||b>H-120)continue;
  ctx.font='bold 13px system-ui';ctx.textAlign='center';const w=ctx.measureText(label).width+12;
  const rect=key==='door'?{left:a-w/2-2,right:a+w/2+2,top:b-13,bottom:b+13}:region(view,px,geometry[key],W,H);
  if(!rect)continue;
  // Keep the previous, still visible letter clip from also sitting the player down.
  const clipExclusion=key==='seat'?region(view,px,clipSolid,W,H,0):null;
  hits.push([key,rect,clipExclusion]);
  if(key!=='door'&&Math.hypot(x-anchor[key][0],z-anchor[key][1])<=.85){
   ctx.strokeStyle='#ffd5a0';ctx.strokeRect(rect.left+.5,rect.top+.5,rect.right-rect.left-1,rect.bottom-rect.top-1);
  }
  ctx.fillStyle='#2a2335';ctx.fillRect(a-w/2,b-10,w,21);ctx.strokeStyle='#ffd5a0';ctx.strokeRect(a-w/2,b-10,w,21);ctx.fillStyle='#ffe4bf';ctx.fillText(label,a,b+5);
 }
}
function status(){
 const s=story.snapshot();let phase=s.phase==='carrying'?'券が差してある席の手紙留めへ':s.phase==='placed'?'窓際の席に座って、外を見る':'窓に映るかせまると、空席の意味';
 el('goal').textContent=door?phase:'階段を上って車両の扉へ';
 const target=door?(s.phase==='carrying'?'clip':s.phase==='placed'?'seat':null):'door';
 const a=anchor[target],near=a&&Math.hypot(x-a[0],z-a[1])<=.85;
 const visible=hits.some(([key])=>key===target), usable=near&&visible&&!err&&!talk;
 const hint=!near?'近くで操作':!visible?'見える位置へ移動':target==='door'?'扉を開ける':target==='clip'?'手紙を置く':'席に座る';
 act.disabled=!usable;
 if(act.textContent!==hint)act.textContent=hint;
 if(act.dataset.target!==(usable?target:''))act.dataset.target=usable?target:'';
}
function action(target, drag=0){
 if(!target||err||talk||drag>12||!hits.some(([key])=>key===target))return;
 if(target==='door'){
  if(door||Math.hypot(x-anchor.door[0],z-anchor.door[1])>.85)return;
  door=true;
  try{
   const A=window.AudioContext||window.webkitAudioContext;
   const audio=A&&new A(), t=audio?.currentTime;
   if(audio){const osc=audio.createOscillator(),volume=audio.createGain();osc.type='triangle';osc.frequency.setValueAtTime(165,t);
   osc.frequency.exponentialRampToValueAtTime(77,t+.14);volume.gain.setValueAtTime(.11,t);
   volume.gain.exponentialRampToValueAtTime(.001,t+.19);osc.connect(volume).connect(audio.destination);osc.onended=()=>audio.close();osc.start();osc.stop(t+.20);}
  }catch{/* Optional door sound. */}
  el('notice').textContent='扉が開き、車内の灯りが漏れた。';dirty=true;status();return;
 }
 const result=story.touch({target,kind:'pointerup',visible:true,drag,x,z});
 if(!result?.effect)return;
 el('notice').textContent=result.effect==='letter-settle'?'手紙を置いた。窓の灯りに淡い金色がさした。':'座ると、窓にかせまるの帽子が浮かんだ。';
 if(result.effect==='seat-reflection'){x=-.93;z=7.42;clear();talk=true;el('talk').hidden=false;el('close').focus();}
 if(result.persisted===false)el('notice').textContent+=' この端末では記録できなかった。';
 dirty=true;status();
}
function clear(){pid=null;axis=[0,0];pad.style.setProperty('--x','0px');pad.style.setProperty('--y','0px');}
function steer(e){const b=pad.getBoundingClientRect(),dx=e.clientX-b.left-b.width/2,dy=e.clientY-b.top-b.height/2,n=Math.max(34,Math.hypot(dx,dy));axis=[dx/n,dy/n];pad.style.setProperty('--x',axis[0]*25+'px');pad.style.setProperty('--y',axis[1]*25+'px');}
pad.onpointerdown=e=>{if(err||talk||pid!==null)return;pid=e.pointerId;pad.setPointerCapture(pid);steer(e);};
pad.onpointermove=e=>{if(e.pointerId===pid)steer(e);};
pad.onpointerup=pad.onpointercancel=pad.onlostpointercapture=e=>{if(e.pointerId===pid)clear();};
function sceneTarget(e){
 const rect=canvas.getBoundingClientRect(),px=e.clientX-rect.left,py=e.clientY-rect.top;
 return hits.find(([,hit,exclude])=>contains(hit,px,py)&&!contains(exclude,px,py))?.[0];
}
canvas.onpointerdown=e=>{
 if(tap||err||talk)return;
 const target=sceneTarget(e);if(target)tap={target,x:e.clientX,y:e.clientY,id:e.pointerId};
};
canvas.onpointercancel=e=>{if(tap?.id===e.pointerId)tap=null;};
canvas.onpointerup=e=>{
 if(tap?.id!==e.pointerId)return;
 const p=tap;tap=null;
 if(sceneTarget(e)===p.target)action(p.target,Math.hypot(e.clientX-p.x,e.clientY-p.y));
};
// Some embedded touch sequences end at the button without a browser click.
 // Capture one real touch gesture and keep keyboard/mouse click semantics.
 let press=null,lastTouch=null;
 const fingers=new Set();
 const isTouch=e=>e.isTrusted&&e.pointerType==='touch';
 const overAct=e=>act.contains(document.elementFromPoint(e.clientX,e.clientY));
 function clearActTouch(e){
  if(press)lastTouch={t:e.timeStamp,x:press.x,y:press.y};
  press=null;fingers.clear();
 }
 function suppressClick(e){
  return e.pointerType==='touch'||e.sourceCapabilities?.firesTouchEvents===true
    ||(lastTouch&&Math.abs(e.timeStamp-lastTouch.t)<900&&Math.hypot(e.clientX-lastTouch.x,e.clientY-lastTouch.y)<24);
 }
 document.addEventListener('pointerdown',e=>{
  if(!isTouch(e))return;
  fingers.add(e.pointerId);
  if(press&&fingers.size>1)press.blocked=true;
  if(!press&&!act.disabled&&e.isPrimary&&fingers.size===1&&overAct(e)){
   press={id:e.pointerId,x:e.clientX,y:e.clientY,target:act.dataset.target,blocked:false};
  }
 },{capture:true,passive:true});
 document.addEventListener('pointermove',e=>{
  if(press?.id===e.pointerId&&Math.hypot(e.clientX-press.x,e.clientY-press.y)>12)press.blocked=true;
 },{capture:true,passive:true});
 document.addEventListener('pointerup',e=>{
  if(!isTouch(e))return;
  fingers.delete(e.pointerId);
  if(press?.id!==e.pointerId)return;
  const p=press;press=null;
  lastTouch={t:e.timeStamp,x:e.clientX,y:e.clientY};
  if(!p.blocked&&!fingers.size&&!act.disabled&&overAct(e)&&act.dataset.target===p.target&&Math.hypot(e.clientX-p.x,e.clientY-p.y)<=12){
   action(p.target);
  }
 },{capture:true,passive:true});
 document.addEventListener('pointercancel',e=>{
  if(!isTouch(e))return;
  fingers.delete(e.pointerId);
  if(press?.id===e.pointerId){lastTouch={t:e.timeStamp,x:e.clientX,y:e.clientY};press=null;}
 },{capture:true,passive:true});
 addEventListener('blur',clearActTouch);
 document.addEventListener('visibilitychange',clearActTouch);
 act.onclick=e=>{
  if(e.pointerType==='touch'||e.sourceCapabilities?.firesTouchEvents===true)return;
  if(e.detail===0||!suppressClick(e))action(act.dataset.target);
 };
el('close').onclick=()=>{talk=false;el('talk').hidden=true;status();};
function fail(){err=true;tap=null;clear();cancelAnimationFrame(raf);el('recover').hidden=false;status();}
function tick(t){
 try{
  const dt=Math.min(.045,(t-current)/1000||0);current=t;
  if(!talk&&story.snapshot().phase!=='revealed'&&(axis[0]||axis[1])){
   const limit=z>.25?.62:1.01;
   x=clamp(x+axis[0]*dt*2.9,-limit,limit);
   z=clamp(z-axis[1]*dt*2.9,-3.6,door?9.5:-.21);
   dirty=true;
  }
  if(dirty&&W>0&&H>0){render();dirty=false;status();}
  raf=requestAnimationFrame(tick);
 }catch{fail();}
}
function boot(){try{ctx=canvas.getContext('2d',{alpha:false});if(!ctx)throw Error();err=false;el('recover').hidden=true;resize();status();raf=requestAnimationFrame(tick);}catch{fail();}}
addEventListener('resize',()=>{try{resize();}catch{fail();}});
addEventListener('blur',()=>{tap=null;clear();});
addEventListener('visibilitychange',()=>{tap=null;if(document.hidden)clear();});
el('retry').onclick=()=>{if(err)boot();};
boot();
