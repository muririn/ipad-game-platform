export const key='ipad-game.station3d.carry-439.v1';
export const walls=[[3.9,4.1,-.5,2.25],[3.9,4.1,3.75,6.5]];
const extent={x:[1.6,.26],z:[.26,1.6]};
const radius=Math.hypot(1.6,.26);
const grid=n=>Number.isFinite(n)&&Number.isInteger(n*2);
const overlap=(a,b)=>a[0]<b[1]&&b[0]<a[1]&&a[2]<b[3]&&b[2]<a[3];
const personClear=(x,z)=>x>=0&&x<=3.5&&z>=0&&z<=6&&!(Math.abs(x-2)<.43&&Math.abs(z-3)<1.75);
export const initial=()=>({px:0,pz:4.5,x:2,z:3,axis:'z',phase:'near'});
export function clear(x,z,xx,zz,axis){
 const e=extent[axis];if(!Array.isArray(e)||![x,z,xx,zz].every(Number.isFinite))return false;
 const [u,v]=e;
 const q=[Math.min(x,xx)-u,Math.max(x,xx)+u,Math.min(z,zz)-v,Math.max(z,zz)+v];
 return q[0]>=-.5&&q[1]<=8.5&&q[2]>=-.5&&q[3]<=6.5&&!walls.some(w=>overlap(q,w));
}
export function turnClear(x,z){
 return [x,z].every(Number.isFinite)&&x-radius>=-.5&&x+radius<=8.5&&z-radius>=-.5&&z+radius<=6.5&&
  !walls.some(([x0,x1,z0,z1])=>Math.hypot(Math.max(x0-x,0,x-x1),Math.max(z0-z,0,z-z1))<radius);
}
export const handle=s=>s.axis==='x'?[s.x-1.62,s.z]:[s.x,s.z+1.62];
export const placedPose=s=>s.axis==='x'&&s.x===6&&s.z===3;
export function restore(v){
 if(!v||![v.px,v.pz,v.x,v.z].every(grid)||v.px<0||v.px>3.5||v.pz<0||v.pz>6||
 !['x','z'].includes(v.axis)||!['near','carry','set'].includes(v.phase)||!clear(v.x,v.z,v.x,v.z,v.axis)||
 (v.phase==='near'&&(v.x!==2||v.z!==3||v.axis!=='z'||!personClear(v.px,v.pz)))||(v.phase==='set'&&!placedPose(v)))return initial();
 return {px:v.px,pz:v.pz,x:v.x,z:v.z,axis:v.axis,phase:v.phase};
}
export function walk(s,dx,dz){
 if(![dx,dz].every(grid)||Math.abs(dx)+Math.abs(dz)!==.5||s.phase==='set')return s;
 if(s.phase==='near'){
  const px=s.px+dx,pz=s.pz+dz;
  if(!personClear(px,pz))return s;
  return {...s,px,pz};
 }
 const x=s.x+dx,z=s.z+dz;
 return clear(s.x,s.z,x,z,s.axis)?{...s,x,z}:s;
}
export function touchHandle(s){
 if(s.phase==='near'){
  const [x,z]=handle(s);
  return Math.hypot(s.px-x,s.pz-z)<=.75?{...s,phase:'carry'}:s;
 }
 return s.phase==='carry'&&placedPose(s)?{...s,phase:'set'}:s;
}
export function rotate(s,delta){
 if(s.phase!=='carry'||!Number.isFinite(delta)||Math.abs(delta)<32||!turnClear(s.x,s.z))return s;
 return {...s,axis:s.axis==='x'?'z':'x'};
}
