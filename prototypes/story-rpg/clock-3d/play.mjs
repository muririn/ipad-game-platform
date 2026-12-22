/* global document, window */
import {adjacent,puzzle} from './clock.mjs';
import {room} from './room.mjs';
const el=id=>document.getElementById(id), canvas=el('view'), face=el('face'), status=el('status');
const game=puzzle(), player={x:2,z:2.8}, paper={x:.71,y:.08,z:1.65}, clock={x:3.4,y:1.78,z:0};
const keys={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]};
let drawing=null;
function setTarget(button,pos){const s=drawing.screen(pos);button.style.left=s.x+'px';button.style.top=s.y+'px';}
function redraw(){if(!drawing)return false;const s=game.value();try{drawing.draw(player,s);}catch{unavailable();return false;}setTarget(el('paper'),paper);setTarget(el('clock'),clock);el('hand').setAttribute('transform','rotate('+s.tick*30+' 90 90)');el('paper').hidden=s.paper;el('owner').hidden=!s.solved;return true;}
function cancel(id){const owned=game.owner();if(!game.cancel(id))return;try{if(face.hasPointerCapture(owned))face.releasePointerCapture(owned);}catch{/* Already released. */}redraw();}
function hide(){cancel();el('closeup').hidden=true;}
function unavailable(){drawing=null;hide();el('paper').hidden=true;el('clock').hidden=true;el('owner').hidden=true;for(const b of document.querySelectorAll('[data-move]'))b.disabled=true;status.textContent='この端末では3D表示を開始できません。';}
function walk(dx,dz){if(!drawing)return;hide();player.x=Math.min(4,Math.max(0,player.x+dx*.55));player.z=Math.min(3,Math.max(0,player.z+dz*.55));redraw();}
function coord(e){const b=face.getBoundingClientRect();return [(e.clientX-b.left-b.width/2)*180/b.width,(e.clientY-b.top-b.height/2)*180/b.height];}
try{drawing=room(canvas);}catch{/* No false playable state. */}
if(!drawing)unavailable();else redraw();
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();unavailable();});
for(let i=0;i<12;i++){const a=i*Math.PI/6;const node=document.createElementNS('http://www.w3.org/2000/svg','text');node.setAttribute('x',String(90+69*Math.sin(a)));node.setAttribute('y',String(95-69*Math.cos(a)));node.setAttribute('text-anchor','middle');node.textContent=String(i===0?12:i);el('dial').append(node);}
for(const btn of document.querySelectorAll('[data-move]'))btn.addEventListener('click',()=>walk(...btn.dataset.move.split(',').map(Number)));
window.addEventListener('keydown',e=>{if(Object.hasOwn(keys,e.key)){e.preventDefault();walk(...keys[e.key]);}});
el('paper').addEventListener('click',()=>{if(!drawing)return;if(!game.pick(player,paper)){status.textContent='ベンチの近くまで歩いてみよう。';return;}el('clue').hidden=false;status.textContent='時刻表を拾った。';redraw();});
el('clock').addEventListener('click',()=>{if(!drawing)return;if(!adjacent(player,clock)){status.textContent='時計に近づこう。';return;}if(!game.value().paper){status.textContent='時計のそばに来た。';return;}el('closeup').hidden=false;});
el('back').addEventListener('click',hide);
face.addEventListener('pointerdown',e=>{if(!drawing||!e.isPrimary||!game.start(player,clock,e.pointerId,...coord(e)))return;try{face.setPointerCapture(e.pointerId);}catch{cancel(e.pointerId);}});
face.addEventListener('pointermove',e=>{if(!drawing||game.owner()!==e.pointerId)return;game.move(e.pointerId,...coord(e));redraw();});
face.addEventListener('pointerup',e=>{if(!drawing||game.owner()!==e.pointerId)return;game.move(e.pointerId,...coord(e));const solved=game.end(e.pointerId);if(solved)hide();if(redraw()&&solved){status.textContent='古い手荷物の持ち主が現れた。';if(e.isTrusted)document.dispatchEvent(new window.Event('clock-fixture-solved'));}});
face.addEventListener('pointercancel',e=>cancel(e.pointerId));face.addEventListener('lostpointercapture',e=>cancel(e.pointerId));window.addEventListener('resize',()=>{hide();redraw();});window.addEventListener('blur',hide);document.addEventListener('visibilitychange',()=>{if(document.hidden)hide();});
