export const targets=Object.freeze({tagA:[1,1],tagB:[1,3],shelfA:[4,1],shelfB:[4,3]});
export const key='ipad-game.station3d.warehouse-247.v1';
const tags=['tagA','tagB'];
export const initial=()=>({x:0,z:2,held:null,placed:[]});
const blocked=(x,z)=>Object.values(targets).some(([a,b])=>x===a&&z===b);
export function advance(s,dx,dz){
  if(![dx,dz].every(Number.isInteger)||Math.abs(dx)+Math.abs(dz)!==1)return s;
  const x=s.x+dx,z=s.z+dz;
  return x>=0&&x<=5&&z>=0&&z<=4&&!blocked(x,z)?{...s,x,z}:s;
}
export function tap(s,id){
  if(!Object.hasOwn(targets,id))return s;
  const [x,z]=targets[id];
  if(Math.abs(x-s.x)+Math.abs(z-s.z)>1)return s;
  const tag='tag'+id.at(-1);
  if(id===tag)return s.held||s.placed.includes(tag)?s:{...s,held:tag};
  return s.held!==tag||s.placed.includes(tag)?s:{...s,held:null,placed:[...s.placed,tag]};
}
export function restore(v){
  if(!v||![v.x,v.z].every(Number.isInteger)||v.x<0||v.x>5||v.z<0||v.z>4||blocked(v.x,v.z)||
  !Array.isArray(v.placed)||v.placed.length>2||!Array.from(v.placed).every(t=>tags.includes(t))||new Set(v.placed).size!==v.placed.length||
  (v.held!==null&&(!tags.includes(v.held)||v.placed.includes(v.held))))return initial();
  return {x:v.x,z:v.z,held:v.held,placed:[...v.placed]};
}

export const dispatchCard=Object.freeze({x:5,y:1.05,z:1});
export function dispatchReady(s){return s.held===null&&s.placed.includes('tagA')&&s.placed.includes('tagB');}
export function canReadDispatch(s){return dispatchReady(s)&&Math.abs(s.x-dispatchCard.x)+Math.abs(s.z-dispatchCard.z)<=1;}
