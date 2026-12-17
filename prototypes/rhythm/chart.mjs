export const BEAT = 0.5, LEAD = 2, WINDOW = 0.16;
const bars = ['0-1-2-1-', '0-2-10-2','1-2-0-2-', '10-2-1-0','2-0-1-0-', '2-10-2-1','0-1-2-10','2-1-0---'];
export const chart=Object.freeze(bars.join('').split('').flatMap((v,i)=>v==='-'?[]:[Object.freeze({lane:Number(v),time:LEAD+i*BEAT/2})]));
export function newRun(){return {notes:chart.map(n=>({...n,done:false})),score:0,combo:0,best:0,hits:0};}
export function advance(run,t){let missed=false;for(const n of run.notes){if(!n.done && t-n.time>WINDOW){n.done=true;missed=true;}}if(missed)run.combo=0;return missed;}
export function tap(run,lane,t){advance(run,t);const n=run.notes.find(n=>!n.done&&n.lane===lane&&Math.abs(n.time-t)<=WINDOW);if(!n){run.combo=0;return '空振り';}n.done=true;const perfect=Math.abs(n.time-t)<=0.075;run.hits++;run.combo++;run.best=Math.max(run.best,run.combo);run.score+=(perfect?100:60)+Math.min(run.combo-1,20)*2;return perfect?'PERFECT':'GOOD';}
