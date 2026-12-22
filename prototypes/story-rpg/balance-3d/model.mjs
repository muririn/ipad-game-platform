export const key='ipad-game.station3d.balance-284.v1';
export const slots=['leftOuter','leftInner','rightInner','rightOuter'];
export const positions=Object.freeze({wood:[1,1],iron:[1,3],leftOuter:[2,1],leftInner:[3,1],rightInner:[4,1],rightOuter:[5,1],drawer:[4,3]});
const arm={leftOuter:-2,leftInner:-1,rightInner:1,rightOuter:2};
const ids=['wood','iron'],homes=['home',...slots];
const blocked=(x,z)=>Object.values(positions).some(([px,pz])=>px===x&&pz===z);
export const initial=()=>({x:0,z:2,held:null,wood:'home',iron:'home',discovered:false});
// Positive moment lowers the right side; negative lowers the left.
export const panHeight=(x,lean)=>.92-lean*(x-3.5)*.17;
export function moment(s){return (arm[s.wood]??0)+2*(arm[s.iron]??0);}
export const balanced=s=>slots.includes(s.wood)&&slots.includes(s.iron)&&moment(s)===0;
export function restore(v){
 const n=initial();
 if(!v||![v.x,v.z].every(Number.isInteger)||v.x<0||v.x>6||v.z<0||v.z>4||blocked(v.x,v.z)||typeof v.discovered!=='boolean')return n;
 if(![...homes,'held'].includes(v.wood)||![...homes,'held'].includes(v.iron))return n;
 if(ids.filter(i=>v[i]==='held').length!==(v.held===null?0:1)||v.held!==null&&(!ids.includes(v.held)||v[v.held]!=='held'))return n;
 if(v.wood===v.iron&&v.wood!=='home')return n;
 return {x:v.x,z:v.z,held:v.held,wood:v.wood,iron:v.iron,discovered:v.discovered};
}
export function move(s,dx,dz){
 if(![dx,dz].every(Number.isInteger)||Math.abs(dx)+Math.abs(dz)!==1)return s;
 const x=s.x+dx,z=s.z+dz;
 return x>=0&&x<=6&&z>=0&&z<=4&&!blocked(x,z)?{...s,x,z}:s;
}
export function touch(s,id){
 if(!Object.hasOwn(positions,id))return s;
 const [x,z]=positions[id];
 if(Math.abs(s.x-x)+Math.abs(s.z-z)>1)return s;
 if(id==='drawer')return balanced(s)&&!s.discovered?{...s,discovered:true}:s;
 if(ids.includes(id)){
  if(s.held===id)return {...s,held:null,[id]:'home'};
  return s.held===null&&s[id]==='home'?{...s,held:id,[id]:'held'}:s;
 }
 const occupied=ids.find(i=>s[i]===id);
 if(occupied)return s.held===null?{...s,held:occupied,[occupied]:'held'}:s;
 return s.held?{...s,[s.held]:id,held:null}:s;
}
