export const stone=Object.freeze({x:3.7,z:1});
const spots=[[.85,2.05],[1.65,1.5],[2.55,1]];
const close=(a,b,r)=>Math.hypot(a.x-b.x,a.z-b.z)<=r;
export function bug(id,t){if(!Number.isInteger(id)||id<0||id>=spots.length)return null;const [x,z]=spots[id],w=t/550+id*.9;return {x:x+.19*Math.sin(w),z:z+.16*Math.cos(w),y:.43+.13*Math.sin(w*.8)};}
export function trial(now){
 const caught=new Set(),player={x:.8,z:2.6};let held=null,stripe=false,stopped=false,last=0;
 function time(){const t=now();if(!Number.isFinite(t)||t<last){held=null;return last;}last=t;return t;}
 return {
 frame(){const t=time();return {player:{...player},caught:[...caught],stripe,hold:held?Math.min(4000,t-held.at):null,bugs:spots.map((_,id)=>bug(id,t)),stone};},
 move(dx,dz){if(stopped||![dx,dz].every(Number.isInteger)||Math.abs(dx)+Math.abs(dz)!==1)return false;held=null;player.x=Math.max(.1,Math.min(4.4,player.x+.48*dx));player.z=Math.max(.35,Math.min(3,player.z+.48*dz));return true;},
 tap(id){if(stopped||held||caught.has(id))return false;const b=bug(id,time());if(!b||!close(player,b,.89))return false;caught.add(id);return true;},
 begin(id){const t=time();if(stopped||held||stripe||!close(player,stone,.82))return false;held={id,at:t};return true;},
 owner(){return held?.id;},
 cancel(id){if(!held||(id!==undefined&&held.id!==id))return false;held=null;return true;},
 release(id){const t=time();if(!held||held.id!==id)return false;const ms=t-held.at;held=null;if(ms<4000||stripe||stopped)return false;stripe=true;return true;},
 stop(){stopped=true;held=null;}
 };}
