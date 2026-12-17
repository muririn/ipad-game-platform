export const initial=()=>({statues:[0,0],lamp:false,won:false,selected:0,emblem:false});
export const targets=[3,6];
export const wrap=n=>(n%8+8)%8;
export function rotate(s,d){if(!s.won&&Math.abs(d)===1)s.statues[s.selected]=wrap(s.statues[s.selected]+d);}
export function lit(s){return s.lamp&&s.statues.every((v,i)=>v===targets[i]);}
export function action(s,op){
 if(s.won)return;
 if(op==='lamp')s.lamp=!s.lamp;
 if(op==='select')s.selected=1-s.selected;
 if(op==='door'&&lit(s))s.won=true;
}
export function shadow(point,light){
 if(point[2]>=light[2])return null;
 const t=light[2]/(light[2]-point[2]);
 return [light[0]+t*(point[0]-light[0]),light[1]+t*(point[1]-light[1]),0.012];
}
export function tip(i,step){
 const a=step*Math.PI/4;
 return [(i===0?-1.45:1.45)+.61*Math.sin(a),1.58,2.22+.61*Math.cos(a)];
}
export const lamp=[0,2.42,4.6];

// Optional after-clear exploration requires the lit room and a left-facing viewpoint.
export function emblemVisible(s,angle){return s.won&&s.lamp&&!s.emblem&&Number.isFinite(angle)&&angle<=-.32&&angle>=-.58;}
export function collectEmblem(s,angle){if(!emblemVisible(s,angle))return false;s.emblem=true;return true;}
