export const STAGE=Object.freeze({start:Object.freeze([-1.65,1.5]),shelter:Object.freeze([-.85,.1]),bench:Object.freeze([-.55,-.7]),window:Object.freeze([.12,-1.2])});
export const initial=()=>({x:STAGE.start[0],z:STAGE.start[1],phase:'rain',lines:0});
const near=(s,[x,z],limit)=>Math.hypot(s.x-x,s.z-z)<=limit;
export function walk(s,x,z){if(!['rain','shelter'].includes(s.phase)||!Number.isFinite(x)||!Number.isFinite(z))return s;x=Math.max(-2.1,Math.min(2.1,x));z=Math.max(-1.85,Math.min(1.85,z));return {...s,x,z,phase:z<=.48?'shelter':'rain'};}
export function sit(s){if(s.phase!=='shelter'||!near(s,STAGE.bench,.85))return s;return {...s,x:STAGE.bench[0]-.24,z:STAGE.bench[1],phase:'seated'};}
export function pushWindow(s,{primary,matched,cancelled,push}={}){if(s.phase!=='seated'||!near(s,STAGE.window,1.1)||primary!==true||matched!==true||cancelled||!Number.isFinite(push)||push<18)return s;return {...s,phase:'open',lines:1};}
