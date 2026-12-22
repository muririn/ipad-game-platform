/* global document, window, performance */
import {trial} from './model.mjs';
import {river} from './river.mjs';
const el=id=>document.getElementById(id),field=el('field'),lantern=el('stone'),status=el('status');
const targets=[...document.querySelectorAll('[data-bug]')],steps=[...document.querySelectorAll('[data-step]')];
let origin=performance.now(),game=trial(()=>performance.now()-origin),scene=null,lastStage=null,shown=null,heldAt=null;
function note(s){status.textContent=s;}
function place(button,point){const s=scene.screen(point);button.style.left=s.x+'px';button.style.top=s.y+'px';}
function cancel(id){const owned=game.owner();if(!game.cancel(id))return;try{if(field.hasPointerCapture(owned))field.releasePointerCapture(owned);}catch{/* Already released. */}lastStage=null;heldAt=null;}
function unavailable(){scene=null;cancel();game.stop();for(const b of [...steps,el('again')])b.disabled=true;note('この環境では3D表示が使えません。');}
function walk(dx,dz){if(!scene)return;cancel();game.move(dx,dz);}
function frame(){if(!scene)return;try{const f=game.frame();scene.draw(f);shown=f;targets.forEach((t,i)=>{t.hidden=f.caught.includes(i);place(t,f.bugs[i]);});place(lantern,{...f.stone,y:.22});el('normal').value=f.caught.length;el('stripe').value=f.stripe?1:0;
 if(f.hold!==null){const stage=f.hold>=4000?2:f.hold>=2200?1:0;if(stage!==lastStage){lastStage=stage;note(['ルゥ「灯を動かさず、待ってみよう」','灯に羽の輪郭が集まってきた。','羽に縞が見えた。そっと指を離そう。'][stage]);}}
}catch{unavailable();return;}window.requestAnimationFrame(frame);}
try{scene=river(field);}catch{/* Failure is explicit. */}
if(scene)window.requestAnimationFrame(frame);else unavailable();
field.addEventListener('webglcontextlost',e=>{e.preventDefault();unavailable();});
function pick(e){
 if(!shown)return null;
 const b=field.getBoundingClientRect(),x=e.clientX-b.left,y=e.clientY-b.top;
 const points=shown.bugs.flatMap((spot,id)=>shown.caught.includes(id)?[]:[{spot,id}]);
 points.push({spot:{...shown.stone,y:.22},id:'stone'});
 let best=null,limit=22;
 for(const {spot,id} of points){const p=scene.screen(spot),d=Math.hypot(p.x-x,p.y-y);if(d<limit){best=id;limit=d;}}
 return best;
}
field.addEventListener('pointerdown',e=>{
 if(!scene||!e.isPrimary||(e.pointerType==='mouse'&&e.button!==0))return;
 const id=pick(e);if(id===null)return;
 if(id!=='stone'){if(game.tap(id))note('光を手のひらで観察した。');else note('もう少し光に近づこう。');return;}
 if(!game.begin(e.pointerId)){note('葉脈模様の石の近くで待とう。');return;}
 heldAt={x:e.clientX,y:e.clientY};
 try{field.setPointerCapture(e.pointerId);}catch{cancel(e.pointerId);note('もう一度、灯を触ってみよう。');}
});
field.addEventListener('pointermove',e=>{if(heldAt&&game.owner()===e.pointerId&&Math.hypot(e.clientX-heldAt.x,e.clientY-heldAt.y)>18){cancel(e.pointerId);note('動きで光が散った。もう一度ゆっくり。');}});
field.addEventListener('pointerup',e=>{
 if(game.owner()!==e.pointerId)return;
 if(!heldAt||Math.hypot(e.clientX-heldAt.x,e.clientY-heldAt.y)>18){cancel(e.pointerId);return;}
 heldAt=null;lastStage=null;
 if(game.release(e.pointerId))note('灯が輪になった。縞のあるホタルを観察帳に記した。');else note('指を早く離すと、光は遠ざかった。');
});
field.addEventListener('pointercancel',e=>cancel(e.pointerId));
field.addEventListener('lostpointercapture',e=>cancel(e.pointerId));
for(const b of steps)b.addEventListener('click',()=>walk(...b.dataset.step.split(',').map(Number)));
const keys={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]};window.addEventListener('keydown',e=>{if(Object.hasOwn(keys,e.key)){e.preventDefault();walk(...keys[e.key]);}});
window.addEventListener('blur',()=>cancel());window.addEventListener('resize',()=>cancel());document.addEventListener('visibilitychange',()=>{if(document.hidden)cancel();});
el('again').addEventListener('click',()=>{if(!scene)return;cancel();origin=performance.now();game=trial(()=>performance.now()-origin);note('同じ川辺。別の追い方を試せる。');});
