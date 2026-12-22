export const START=Object.freeze([-.85,1.35]), WEDGE=Object.freeze([-1.25,.57]), BAD=Object.freeze([-.43,-.62]), GOOD=Object.freeze([.48,-.62]);
export const initial=()=>({x:START[0],z:START[1],kind:'ground',rejected:0,line:0});
const close=(s,[x,z],r)=>Math.hypot(s.x-x,s.z-z)<=r;
export function walk(s,x,z){if(s.kind==='wedged'||!Number.isFinite(x)||!Number.isFinite(z))return s;return {...s,x:Math.max(-1.95,Math.min(1.95,x)),z:Math.max(-.18,Math.min(1.75,z))};}
export function pick(s){return s.kind==='ground'&&close(s,WEDGE,.75)?{...s,kind:'held'}:s;}
export function place(s,{primary,matched,cancelled,x,z}={}){
 if(s.kind!=='held'||primary!==true||matched!==true||cancelled||!Number.isFinite(x)||!Number.isFinite(z))return s;
 const targets=[[GOOD,true],[BAD,false]];
 for(const [point,works] of targets)if(close({x,z},point,.22)&&close(s,point,.85))return works?{...s,kind:'wedged',line:1}:s.rejected?s:{...s,rejected:1};
 return s;
}
export const hand=s=>[s.x-.19,s.z+.04];
