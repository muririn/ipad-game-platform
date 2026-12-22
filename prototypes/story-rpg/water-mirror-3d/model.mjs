export const key='ipad-game.station3d.water-mirror-430.v1';
export const target=Object.freeze([-.55,.55,.17,.69]),decoy=Object.freeze([1.60,2.70,.17,.69]);
export const emblem=Object.freeze([[-.25,-.04,1.80,2.20],[.04,.25,1.96,2.20],[-.04,.04,1.80,1.96]]);
export const initial=found=>({x:2,away:false,found:found===true});
export const eye=s=>[s.x,1.5,3];
const within=([x,z],[l,r,b,t])=>x>=l&&x<=r&&z>=b&&z<=t;
export function move(s,d){return Number.isInteger(d)&&Math.abs(d)===1?{...s,x:Math.max(-2,Math.min(2,s.x+d*.5))}:s;}
export function turn(s){return {...s,away:!s.away};}
function clip(poly,axis,limit,side){
 const out=[];for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length],sa=(a[axis]-limit)*side,sb=(b[axis]-limit)*side;
  if(sa>=0)out.push(a);
  if((sa>=0)!==(sb>=0)){const t=sa/(sa-sb);out.push(a.map((v,j)=>v+(b[j]-v)*t));}
 }return out;
}
export function reflection(s){
 if(s.away)return [];
 const [ex,ey,ez]=eye(s),[l,r,b,t]=target;
 return emblem.map(([x1,x2,y1,y2])=>{
  let poly=[[x1,y1],[x2,y1],[x2,y2],[x1,y2]].map(([x,y])=>{const q=ey/(ey+y);return [ex+q*(x-ex),ez+q*(-3-ez)];});
  for(const [axis,limit,side] of [[0,l,1],[0,r,-1],[1,b,1],[1,t,-1]])poly=clip(poly,axis,limit,side);
  return poly;
 }).filter(poly=>poly.length>=3&&Math.abs(poly.reduce((a,v,i)=>{const next=poly[(i+1)%poly.length];return a+v[0]*next[1]-next[0]*v[1];},0))>1e-6);
}
export function discover(s,x,z){
 if(s.found||s.away||![x,z].every(Number.isFinite)||!within([x,z],target)||Math.hypot(s.x-x,3-z)>2.7||!reflection(s).length)return s;
 return {...s,found:true};
}
export function groundRay(s,nx,ny,aspect){
 const dy=(.9*(ny/1.4)-.435)/(.9*.9+.435*.435),dz=(.435*(ny/1.4)+.9)/(.9*.9+.435*.435);
 if(![nx,ny,aspect,dy,dz].every(Number.isFinite)||Math.abs(nx)>1||Math.abs(ny)>1||aspect<=0||dy>=0)return null;
 const t=-1.5/dy;if(t<=0)return null;const sign=s.away?-1:1;
 return [s.x+sign*t*nx*aspect/1.4,3-sign*t*dz];
}
