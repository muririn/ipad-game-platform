export const doors=Object.freeze({clock:Object.freeze({x:-1.35,z:1.05}),warehouse:Object.freeze({x:1.35,z:1.05}),tilt:Object.freeze({x:0,z:1.05}),ferry:Object.freeze({x:1.35,z:2.65})});
export function routes(values,host){
 const h=new globalThis.URL(host),result={};const expected={clock:'/clock/',warehouse:'/warehouse/',tilt:'/tilt/',ferry:'/ferry/'};
 if(h.protocol!=='http:'||h.hostname!=='127.0.0.1'||!h.port||h.username||h.password||h.pathname!=='/'||h.search||h.hash)throw new Error('Hub origin invalid');
 for(const key of Object.keys(expected)){
  const u=new globalThis.URL(values[key]);
  if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||!u.port||u.origin===h.origin||u.pathname!==expected[key]||u.username||u.password||u.search||u.hash)throw new Error('Child origin invalid');result[key]=u.href;
 }
 if(new Set(Object.values(result).map(u=>new globalThis.URL(u).origin)).size!==Object.keys(expected).length)throw new Error('Child origins must differ');
 return Object.freeze(result);
}
export function foyer(){
 let p={x:0,z:2.7},visit=null,seq=0,entry=null;
 return {
  state(){return {p:{...p},visit:visit&&{...visit}};},
  move(dx,dz){if(visit||![dx,dz].every(Number.isInteger)||Math.abs(dx)+Math.abs(dz)!==1)return false;p={x:Math.max(-1.9,Math.min(1.9,p.x+dx*.42)),z:Math.max(.65,Math.min(3.1,p.z+dz*.42))};return true;},
  enter(key,earned=false){if(visit||!Object.hasOwn(doors,key)||(key==='ferry'&&earned!==true))return null;const d=doors[key];if(Math.hypot(p.x-d.x,p.z-d.z)>.78)return null;entry={...p};visit={key,seq:++seq};return {...visit};},
  back(token){if(!visit||token?.seq!==visit.seq||token?.key!==visit.key)return false;const d=doors[visit.key];p=['tilt','ferry'].includes(visit.key)?entry:{x:d.x,z:d.z+.56};entry=null;visit=null;return true;}
 };
}
