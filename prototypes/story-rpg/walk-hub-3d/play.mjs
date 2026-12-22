/* global document, window, location, crypto, URL */
import addresses from './fixture-config.mjs';
import {doors,foyer,routes} from './model.mjs';
import {receiptMatches} from './receipt.mjs';
import {hall} from './scene.mjs';
const el=id=>document.getElementById(id),model=foyer(),state=el('where');
const names={clock:'待合室',warehouse:'荷物倉庫',tilt:'石庭',ferry:'坂の出口'};
let scene=null,links=null,active=null,receipt=null,clue=false,dispatch=false,arrived=false;
window.addEventListener('message',event=>{
 if(active?.key==='clock'&&receiptMatches(receipt,event,clue)){clue=true;el('hubClue').hidden=false;}
 else if(active?.key==='warehouse'&&clue&&receiptMatches(receipt,event,dispatch,'dispatch-done')){dispatch=true;el('dispatchGoal').hidden=false;el('ferry').disabled=false;}
 else if(active?.key==='ferry'&&dispatch&&receiptMatches(receipt,event,arrived,'ferry-done')){arrived=true;el('ferryArrival').hidden=false;}
});
function fail(){scene=null;for(const b of document.querySelectorAll('#hub button'))b.disabled=true;state.textContent='この環境では3Dの試遊口を開けません。';}
function draw(){if(!scene||active)return;const s=model.state();try{scene.draw(s.p,dispatch);el('view').dataset.position=JSON.stringify(s.p);}catch{fail();return;}for(const [key,d] of Object.entries(doors)){const q=scene.screen({...d,y:key==='ferry'?.42:1.06});el(key).style.left=q.x+'px';el(key).style.top=q.y+'px';}}
function step(dx,dz){if(scene&&!active&&model.move(dx,dz))draw();}
function open(key){if(!scene||!links||active)return;const visit=model.enter(key,dispatch);if(!visit){state.textContent='戸口まで近づこう。';return;}active=visit;
 const frame=document.createElement('iframe');frame.id='sceneFrame';frame.title=names[key];frame.setAttribute('sandbox','allow-scripts allow-same-origin');frame.referrerPolicy='no-referrer';frame.src=links[key];
 const kind=key==='clock'?'clock-init':key==='warehouse'&&clue&&!dispatch?'dispatch-init':key==='ferry'&&dispatch?'ferry-init':null;
 if(kind)frame.addEventListener('load',()=>{if(active!==visit||!receipt||receipt.source!==frame.contentWindow)return;const {origin,visit:number,token}=receipt;receipt.source.postMessage({v:1,kind,visit:number,token},origin);},{once:true});
 el('doorLabel').textContent=names[key]+'（戻るボタンでいつでも駅へ）';el('hub').hidden=true;el('visit').hidden=false;el('slot').replaceChildren(frame);if(kind)receipt={origin:new URL(links[key]).origin,source:frame.contentWindow,visit:visit.seq,token:crypto.randomUUID()};el('back').focus({preventScroll:true});}
function back(){if(!active||!model.back(active))return;const key=active.key;receipt=null;el('slot').replaceChildren();active=null;el('visit').hidden=true;el('hub').hidden=false;state.textContent=names[key]+'の前へ戻った。';draw();(['tilt','ferry'].includes(key)?el(key):state).focus({preventScroll:true});}
try{links=routes(addresses,location.origin);scene=hall(el('view'));}catch{/* A bad configuration does not create a frame. */}
if(scene)draw();else fail();
for(const b of document.querySelectorAll('[data-step]'))b.addEventListener('click',()=>step(...b.dataset.step.split(',').map(Number)));
for(const key of Object.keys(doors))el(key).addEventListener('click',()=>open(key));el('back').addEventListener('click',back);
window.addEventListener('resize',draw);el('view').addEventListener('webglcontextlost',e=>{e.preventDefault();fail();});
