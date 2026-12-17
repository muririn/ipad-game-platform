const duration=30_000;
const pick=(random,previous)=>{const slot=Math.floor(Math.min(.999999,Math.max(0,random))*(previous===null?9:8));return previous!==null&&slot>=previous?slot+1:slot};
export function begin(now,random){return {phase:'playing',end:now+duration,switchAt:now+1400,target:pick(random,null),score:0,miss:0,hits:0,combo:0,note:'光ったマスをタップ！'}}
export function tick(s,now,random){
 if(s.phase!=='playing')return s;
 if(now>=s.end)return {...s,phase:'done',target:null};
 if(now>=s.switchAt)return {...s,target:pick(random,s.target),switchAt:now+1400,combo:0,note:'別のマスへ飛んだ！'};
 return s;
}
export function tap(s,i,now,random){
 if(!Number.isInteger(i)||i<0||i>8||s.phase!=='playing')return s;
 const current=tick(s,now,random);
 if(current!==s)return current;
 if(i!==s.target)return {...s,score:Math.max(0,s.score-1),miss:s.miss+1,combo:0,note:'空振り！'};
 const combo=s.combo+1;
 return {...s,hits:s.hits+1,combo,score:s.score+(combo%5===0?3:1),switchAt:now+Math.max(650,1400-combo*25),target:pick(random,s.target),note:combo%5===0?'5連続ボーナス！':'捕まえた！ '+combo+' 連続'};
}
