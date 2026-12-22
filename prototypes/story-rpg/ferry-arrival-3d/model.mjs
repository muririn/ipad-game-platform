export const rue=Object.freeze({x:-.72,z:7.55});
export const grade=z=>.68-.095*z;
export function arrival(){
 let x=0,z=.65,delivered=false;
 return {
  state:()=>({x,z,delivered}),
  move(dx,dz){if(!Number.isInteger(dx)||!Number.isInteger(dz)||Math.abs(dx)+Math.abs(dz)!==1)return false;
   const nx=Math.max(-1.7,Math.min(1.7,x+dx*.55)),nz=Math.max(.55,Math.min(8.15,z+dz*.55));
   if(nz>=2.45&&nz<=4.15&&nx>-.45)return false;
   x=nx;z=nz;return true;},
  give(){if(delivered||Math.hypot(x-rue.x,z-rue.z)>.82)return false;delivered=true;return true;}
 };
}
