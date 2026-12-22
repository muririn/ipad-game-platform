/* global document, window */
import {cartFixture,STEP} from './model.mjs';
import {yard,grade} from './yard.mjs';
const el=id=>document.getElementById(id),cv=el('yard'),target=el('target'),status=el('status'),model=cartFixture();
let scene,last=null,carry=0;
const roles={latched:'留め金',rolling:'制動レバー',bumper:'台車を押し戻す',returning:'台車を押し戻す',parked:'停車できた'};
function loss(){scene=null;cancel();target.hidden=true;el('reward').hidden=true;status.textContent='3D表示を開始できません。';}
function cancel(id){const previous=model.state().owner;if(!model.cancel(id))return;try{if(cv.hasPointerCapture(previous))cv.releasePointerCapture(previous);}catch{/* Already released. */}}
function interrupt(){cancel();carry=0;last=null;}
function frame(t){if(!scene)return;if(last!==null)carry+=Math.min(.1,(t-last)/1000);last=t;while(carry>=STEP){model.step();carry-=STEP;}
 const s=model.state();try{scene.draw(s);}catch{loss();return;}
 const y=grade(s.z)+(s.phase==='rolling'?.48:s.phase==='latched'?.25:.18);const point=scene.screen({x:0,y,z:s.z});
 target.style.left=point.x+'px';target.style.top=point.y+'px';target.hidden=s.phase==='parked';target.textContent=roles[s.phase];
 if(status.dataset.phase!==s.phase){status.dataset.phase=s.phase;status.textContent=roles[s.phase];}status.dataset.cartZ=String(s.z);el('speed').value=s.v;el('reward').hidden=s.reward!==1;
 window.requestAnimationFrame(frame);
}
try{scene=yard(cv);}catch{/* Report below. */}if(scene)window.requestAnimationFrame(frame);else loss();
cv.addEventListener('webglcontextlost',e=>{e.preventDefault();loss();});cv.addEventListener('pointerdown',e=>{if(!scene||!e.isPrimary||target.hidden||(e.pointerType==='mouse'&&e.button!==0))return;
 const b=target.getBoundingClientRect();if(Math.hypot(e.clientX-b.left-b.width/2,e.clientY-b.top-b.height/2)>26)return;
 const {phase}=model.state();if(phase==='latched'){model.releaseLatch();return;}if(phase==='bumper'||phase==='returning'){model.pushBack();return;}
 if(model.brake(e.pointerId)){try{cv.setPointerCapture(e.pointerId);}catch{cancel(e.pointerId);}}
});
for(const type of ['pointerup','pointercancel','lostpointercapture'])cv.addEventListener(type,e=>cancel(e.pointerId));
for(const button of document.querySelectorAll('[data-step]'))button.addEventListener('click',()=>{if(scene)model.move(...button.dataset.step.split(',').map(Number));});
window.addEventListener('blur',interrupt);window.addEventListener('resize',interrupt);document.addEventListener('visibilitychange',()=>{if(document.hidden)interrupt();});
