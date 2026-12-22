/* global document, window */
import {arrival,rue,grade} from './model.mjs';
import {landing} from './scene.mjs';
const el=id=>document.getElementById(id),canvas=el('view'),status=el('status'),target=el('rue'),play=arrival();
let scene=null,cardEnabled=!document.querySelector('main').hasAttribute('data-hub-gated');
document.addEventListener('ferry-card-enabled',()=>{cardEnabled=true;});
function unavailable(){scene=null;target.hidden=true;el('reply').hidden=true;for(const b of document.querySelectorAll('[data-step]'))b.disabled=true;status.textContent='この環境では3Dの渡し場を表示できません。';}
function render(){
 if(!scene)return false;
 const s=play.state();try{scene.draw(s);}catch{unavailable();return false;}
 const c=scene.screen({x:rue.x,y:grade(rue.z)+.57,z:rue.z});
 target.hidden=s.delivered||c.x<22||c.y<22||c.x>canvas.clientWidth-22||c.y>canvas.clientHeight-22;
 target.style.left=c.x+'px';target.style.top=c.y+'px';
 return true;
}
function move(dx,dz){if(!scene)return;if(!play.move(dx,dz))status.textContent='石壁の左から回り込もう。';else if(!play.state().delivered)status.textContent='軒の灯の下にルゥが待っている。';render();}
try{scene=landing(canvas);}catch{/* Render failure below. */}
if(!scene)unavailable();else render();
for(const n of document.querySelectorAll('[data-step]'))n.addEventListener('click',()=>move(...n.dataset.step.split(',').map(Number)));
const keys={ArrowUp:[0,1],ArrowDown:[0,-1],ArrowLeft:[-1,0],ArrowRight:[1,0]};
window.addEventListener('keydown',e=>{if(Object.hasOwn(keys,e.key)){e.preventDefault();move(...keys[e.key]);}});
target.addEventListener('click',e=>{if(!scene||!e.isTrusted)return;if(!cardEnabled){status.textContent='駅で宛名札を受け取ってから、坂の出口を通ろう。';return;}if(!play.give()){status.textContent='渡し守のそばまで歩き、宛名札を手渡そう。';return;}
 if(render()){el('reply').hidden=false;status.textContent='宛名札を渡した。灯の先に、対岸へ続く橋が見える。';document.dispatchEvent(new window.Event('ferry-card-delivered'));}
});
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();unavailable();});
window.addEventListener('resize',render);
