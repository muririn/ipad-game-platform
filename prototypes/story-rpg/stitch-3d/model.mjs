export const key='ipad-game.station3d.stitch-418.v1';
export const shelf=[1,1], table=[4,2];
export const holes=[[-.50,-.66],[.50,-.66],[-.50,0],[.50,0],[-.50,.66],[.50,.66]];
const spots=[shelf,table];
const room=(x,z)=>Number.isInteger(x)&&Number.isInteger(z)&&x>=0&&x<=5&&z>=0&&z<=4&&!spots.some(([a,b])=>a===x&&b===z);
export const initial=()=>({x:0,z:2,phase:'shelf',count:0});
export function restore(v){
 if(!v||!room(v.x,v.z)||!['shelf','held','table'].includes(v.phase)||!Number.isInteger(v.count)||v.count<0||v.count>6||(v.count>0&&v.phase!=='table'))return initial();
 return {x:v.x,z:v.z,phase:v.phase,count:v.count};
}
export function move(s,dx,dz){
 if(s.phase==='table'||![dx,dz].every(Number.isInteger)||Math.abs(dx)+Math.abs(dz)!==1||!room(s.x+dx,s.z+dz))return s;
 return {...s,x:s.x+dx,z:s.z+dz};
}
export function tap(s,id){
 const p=id==='shelf'?shelf:id==='table'?table:null;
 if(!p||Math.abs(s.x-p[0])+Math.abs(s.z-p[1])!==1)return s;
 if(s.phase==='shelf'&&id==='shelf')return {...s,phase:'held'};
 if(s.phase==='held'&&id==='table')return {...s,phase:'table'};
 return s;
}
export function begin(s,id,hole){
 if(s.phase!=='table'||s.count===6||!Number.isSafeInteger(id)||hole!==Math.max(0,s.count-1))return {state:s,stroke:null};
 return {state:s.count?s:{...s,count:1},stroke:id};
}
export function stitch(s,stroke,id,hole){
 if(stroke===null||stroke!==id||s.phase!=='table'||s.count===6||hole!==s.count)return s;
 return {...s,count:s.count+1};
}
