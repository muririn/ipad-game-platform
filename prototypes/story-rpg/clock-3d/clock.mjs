export const TARGET=8;
export const adjacent=(p,o)=>Math.hypot(p.x-o.x,p.z-o.z)<=.95;
export const mark=(dx,dy)=>(Math.round(Math.atan2(dx,-dy)*6/Math.PI)+12)%12;
export function puzzle(){
 let paper=false,solved=false,tick=0,drag=null;
 return {
  pick(p,o){if(adjacent(p,o))paper=true;return paper;},
  start(p,o,id,dx,dy){const r=Math.hypot(dx,dy);if(!paper||solved||drag||!adjacent(p,o)||r<16||r>75||mark(dx,dy)!==tick)return false;drag={id,tick};return true;},
  move(id,dx,dy){if(drag?.id===id&&Math.hypot(dx,dy)>=12)tick=mark(dx,dy);},
  owner(){return drag?.id;},
  cancel(id){if(!drag||(id!==undefined&&drag.id!==id))return false;tick=drag.tick;drag=null;return true;},
  end(id){if(!drag||drag.id!==id)return false;drag=null;if(tick!==TARGET||solved)return false;solved=true;return true;},
  value(){return {paper,solved,tick};}
 };
}
