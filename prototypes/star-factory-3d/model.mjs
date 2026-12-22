const near=Object.freeze([[-1.65,-.65],[-1.2,1.25],[.05,1.55],[1.15,1.35]].map(Object.freeze));
const far=Object.freeze([2.2,-1]);
export const deposits=Object.freeze([...near,far]);
export const machine=Object.freeze([0,-1]);
export const tray=Object.freeze([-2.1,.9]);
export const initial=()=>({taken:0,lens:'locked'});
export function collect(s,i){if(!Number.isInteger(i)||i<0||i>3||s.taken&(1<<i))return s;const taken=s.taken|(1<<i);return {...s,taken,lens:taken===15?'ready':s.lens};}
export function inRange(x,z,lens){return (x-machine[0])**2+(z-machine[1])**2<=(lens==='fitted'?2.5:1.25)**2;}
export function release(s,startedOnLens,destination,cancelled=false){if(cancelled||!startedOnLens||destination!=='socket'||s.lens!=='ready')return s;const lens='fitted';return {lens,taken:inRange(...far,lens)?s.taken|16:s.taken};}
export const count=s=>deposits.reduce((n,_,i)=>n+Number(Boolean(s.taken&(1<<i))),0);
