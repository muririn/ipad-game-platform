/* global document, window */
import {initial,move,turn,discover,groundRay,key} from './model.mjs';
import {mirror} from './mirror.mjs';
const canvas=document.querySelector('canvas'),out=document.querySelector('output');
let found=false;try{found=globalThis.localStorage.getItem(key)==='1';}catch{/* No persistence available. */}
let s=initial(found),scene=null,pointer=null;
function loss(){scene=null;pointer=null;out.textContent='3D表示を開始できません。';for(const b of document.querySelectorAll('button'))b.disabled=true;}
function render(){if(!scene)return;try{scene.draw(s);}catch{loss();}}
function change(next){if(next===s)return;const discovered=!s.found&&next.found;s=next;if(discovered){try{globalThis.localStorage.setItem(key,'1');}catch{/* State remains in this session. */}out.textContent='ユイ「昔はこの印を、忘れ物返しに使ったんだね。」';}else out.textContent=s.found?'見つけた印は覚えている。':'雨の跡をよく見てみよう。';render();}
try{scene=mirror(canvas);}catch{/* Fail below. */}if(!scene)loss();else{out.textContent=s.found?'見つけた印は覚えている。':'雨の跡をよく見てみよう。';render();}
for(const b of document.querySelectorAll('[data-move]'))b.addEventListener('click',()=>{if(scene)change(move(s,Number(b.dataset.move)));});
document.querySelector('[data-turn]').addEventListener('click',()=>{if(scene)change(turn(s));});
canvas.addEventListener('pointerdown',e=>{if(!scene||pointer||!e.isPrimary||(e.pointerType==='mouse'&&e.button!==0))return;pointer={id:e.pointerId,x:e.clientX,y:e.clientY};try{canvas.setPointerCapture(e.pointerId);}catch{pointer=null;}});
canvas.addEventListener('pointerup',e=>{if(!scene||pointer?.id!==e.pointerId)return;const p=pointer;pointer=null;if(Math.hypot(p.x-e.clientX,p.y-e.clientY)>12)return;const r=canvas.getBoundingClientRect();if(!r.width||!r.height)return;const hit=groundRay(s,2*(e.clientX-r.left)/r.width-1,1-2*(e.clientY-r.top)/r.height,r.width/r.height);if(hit)change(discover(s,...hit));});
for(const name of ['pointercancel','lostpointercapture'])canvas.addEventListener(name,e=>{if(pointer?.id===e.pointerId)pointer=null;});
window.addEventListener('resize',()=>{pointer=null;render();});window.addEventListener('blur',()=>{pointer=null;});document.addEventListener('visibilitychange',()=>{if(document.hidden)pointer=null;});canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();loss();});
