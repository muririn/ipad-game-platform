export function board(){
 let id=null,a=0,x=-.62,v=0,state='play',origin=0;
 return {
  start(i,p){if(id!==null||state!=='play'||!Number.isFinite(p))return false;id=i;origin=p;return true;},
  move(i,p){if(i!==id||id===null||!Number.isFinite(p))return;a=Math.max(-.30,Math.min(.30,(p-origin)*.004));},
  end(i){if(i!==undefined&&i!==id)return;id=null;a=0;},
  tick(){if(state!=='play')return;v=(v+3.4*Math.sin(a)/120)*.994;x+=v/120;
   if(Math.abs(x-.42)<.085&&Math.abs(v)<=1.25){state='won';a=0;id=null;}
   else if(Math.abs(x)>1.03){state='fall';a=0;id=null;}},
  read(){return {a,x,v,state,id};}
 };
}
