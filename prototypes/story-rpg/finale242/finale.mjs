const KEY='pico-finale-242-v1';
const targets={clip:{x:-.95,z:7},seat:{x:-.95,z:7.45}};
const phases=['carrying','placed','revealed'];
const blank=()=>({v:1,phase:'carrying'});
const valid=s=>s&&typeof s==='object'&&Object.keys(s).length===2&&s.v===1&&phases.includes(s.phase);
export function createFinale(storage){
 let state=blank(), active=true, persisted=false;
 try{const raw=storage.getItem(KEY);if(typeof raw==='string'&&raw.length<=80){const v=JSON.parse(raw);if(valid(v)){state=v;persisted=true;}}}catch{}
 const snapshot=()=>({phase:state.phase,letter:state.phase==='carrying'?'carried':'on-seat',
   lamp:state.phase!=='carrying',reflection:state.phase==='revealed',active,persisted});
 function touch(input){
   if(!active||!input||input.kind!=='pointerup'||input.visible!==true||!Number.isFinite(input.x)||!Number.isFinite(input.z)||
      !Number.isFinite(input.drag)||input.drag<0||input.drag>12)return null;
   const expected=state.phase==='carrying'?'clip':state.phase==='placed'?'seat':null;
   if(!expected||input.target!==expected)return null;
   const p=targets[expected];
   if(Math.hypot(input.x-p.x,input.z-p.z)>.85)return null;
   state={v:1,phase:expected==='clip'?'placed':'revealed'};
   try{storage.setItem(KEY,JSON.stringify(state));persisted=true;}catch{persisted=false;}
   return {effect:expected==='clip'?'letter-settle':'seat-reflection',persisted};
 }
 function leave(){active=false;return snapshot();}
 return {snapshot,touch,leave};
}
