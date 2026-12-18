export const fresh=()=>({bread:0,total:0,rate:0,level:0,batch:0,bursts:0});
export const cost=s=>[6,18,125,175,500,1500][s.level]??null;
export const ovenCost=38;
export function buyOven(s){
 if(s.level!==1||s.bread<ovenCost)return s;
 return {...s,bread:s.bread-ovenCost,level:3,rate:12};
}
const award=(s,n)=>{
 const batch=s.batch+n, ovens=Math.floor(batch/24);
 const bonus=ovens*6;
 return {...s,bread:s.bread+n+bonus,total:s.total+n+bonus,batch:batch%24,bursts:s.bursts+ovens};
};
export const knead=s=>award(s,1);
export const tick=(s,ms)=>award(s,s.rate*Math.max(0,Math.min(2000,ms))/1000);
export function upgrade(s){
 const price=cost(s);
 if(price===null||s.bread<price)return s;
 return {...s,bread:s.bread-price,level:s.level+1,rate:[1,4,12,32,80,150][s.level]};
}
