export const bands=Object.freeze([.9,.1,-.7]);
export const start=Object.freeze([0,1.65]);
export const mouth=Object.freeze([0,-1.52]);
export const initial=()=>({x:start[0],z:start[1],covered:0,heat:0,roll:0});
export const coveredCount=s=>bands.reduce((n,_,i)=>n+Number(Boolean(s.covered&(1<<i))),0);
export const radius=s=>.24+.06*coveredCount(s);
export function advance(s,x,z){
 if(s.heat!==0||!Number.isFinite(x)||!Number.isFinite(z))return s;
 x=Math.max(-1.4,Math.min(1.4,x));z=Math.max(-1.85,Math.min(1.85,z));
 const dx=x-s.x,dz=z-s.z,d=Math.hypot(dx,dz);
 if(d===0)return s;
 const steps=Math.ceil(d/.035),unit=d/steps;
 const n={...s};
 for(let i=1;i<=steps;i++){
   n.x=s.x+dx*i/steps;n.z=s.z+dz*i/steps;n.roll+=unit/radius(n);
   for(const [j,b] of bands.entries())if(Math.abs(n.x)<.49&&Math.abs(n.z-b)<.13)n.covered|=1<<j;
   if(n.covered===7&&Math.abs(n.x-mouth[0])<.29&&Math.abs(n.z-mouth[1])<.12){n.heat=3;break;}
 }
 return n;
}
