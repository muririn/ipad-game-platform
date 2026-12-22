export const key='ipad-game.station3d.speaking-pipe-431.v1';
export const ring=[4,2],column=[2,2];
const point=(x,z)=>Number.isInteger(x)&&Number.isInteger(z)&&x>=0&&x<=5&&z>=0&&z<=4&&![ring,column].some(([a,b])=>a===x&&b===z);
export const initial=()=>({x:0,z:2,detent:0,heard:false});
export const visible=s=>s.z>=3||s.x>=3;
export const near=s=>visible(s)&&Math.abs(s.x-ring[0])+Math.abs(s.z-ring[1])===1;
export function restore(v){
 if(!v||!point(v.x,v.z)||!Number.isInteger(v.detent)||v.detent<0||v.detent>2||typeof v.heard!=='boolean')return initial();
 return {x:v.x,z:v.z,detent:v.detent,heard:v.heard};
}
export function step(s,dx,dz){
 if(![dx,dz].every(Number.isInteger)||Math.abs(dx)+Math.abs(dz)!==1||!point(s.x+dx,s.z+dz))return s;
 return {...s,x:s.x+dx,z:s.z+dz};
}
export function begin(s,id,x){return near(s)&&Number.isSafeInteger(id)&&Number.isFinite(x)?{id,x,detent:s.detent}:null;}
export function preview(s,hold,id,x){
 if(!near(s)||hold?.id!==id||!Number.isFinite(x))return s.detent;
 const delta=x-hold.x;
 return Math.max(0,Math.min(2,hold.detent+Math.sign(delta)*Math.floor(Math.abs(delta)/26)));
}
export function align(s,detent){
 if(!near(s)||!Number.isInteger(detent)||detent<0||detent>2||detent===s.detent)return s;
 return {...s,detent,heard:s.heard||detent===2};
}
export function release(s,hold,id,x){return hold&&hold.id===id?align(s,preview(s,hold,id,x)):s;}
