export const PARK=Object.freeze([2.6,3.02]);
export const STEP=1/60;
const round=n=>Math.round(n*1e8)/1e8;
export function cartFixture(){
 let z=.48,v=0,phase='latched',owner=null,angle=0,reward=0,player={x:.75,z:.73};
 const near=()=>Math.hypot(player.x,player.z-z)<=.9;
 const end=()=>{owner=null;};
 function step(){
  if(phase!=='rolling')return;
  if(owner!==null&&!near())end();
  const brake=owner!==null;
  v=round(Math.max(0,Math.min(1.65,v+(brake?-2.4:.82)*STEP)));
  const dist=v*STEP;z=round(z+dist);angle=round(angle+dist/.14);
  if(brake&&v===0&&z>=PARK[0]&&z<=PARK[1]){phase='parked';reward=1;end();}
  else if(z>=4.15){z=4.15;v=0;phase='bumper';end();}
 }
 return {
  state:()=>({z,v,phase,owner,angle,reward,player:{...player}}),
  move(dx,dz){if(!Number.isInteger(dx)||!Number.isInteger(dz)||Math.abs(dx)+Math.abs(dz)!==1)return false;player={x:Math.max(.45,Math.min(2,player.x+dx*.22)),z:Math.max(.2,Math.min(4.35,player.z+dz*.34))};if(!near())end();return true;},
  releaseLatch(){if(phase!=='latched'||!near())return false;phase='rolling';return true;},
  brake(id){if(!Number.isInteger(id)||phase!=='rolling'||owner!==null||!near())return false;owner=id;return true;},
  cancel(id){if(owner===null||(id!==undefined&&id!==owner))return false;end();return true;},
  pushBack(){if(!near()||!['bumper','returning'].includes(phase))return false;const d=Math.min(.55,z-.48);z=round(z-d);angle=round(angle-d/.14);phase=z===.48?'latched':'returning';return true;},
  step
 };}
