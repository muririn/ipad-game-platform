import { URL } from 'node:url';
import { log } from 'node:console';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
const script=html.match(/<script id="game">([\s\S]*?)<\/script>/)[1];
const {first,mine,buy,tick,yieldOf,PITY,shafts}=runInNewContext(script+'\n;({first,mine,buy,tick,yieldOf,PITY,shafts});');
const trajectories={
 '手掘り':s=>buy(s,'shaft'),
 '掘削機1台':s=>s.miners===0?buy(s,'bot'):buy(s,'shaft'),
 '強化と増設':s=>{
   const open=buy(s,'shaft');
   if(open!==s)return open;
   if(s.miners===0||(s.shaft===s.rares&&s.rares>0&&s.miners<3))return buy(s,'bot');
   return s.tool<(s.rares||1)?buy(s,'tool'):s;
 },
};
function run(seed, route) {
 let s=first(seed),early=0,second=0;
 for(let seconds=1;seconds<=150;seconds++) {
   s=route(s);
   s=mine(mine(s));
   s=tick(s,1);
   if(!early&&s.rares>=1)early=seconds;
   if(!second&&s.rares>=2)second=seconds;
   if(s.rares===3)return {seconds,early,second,s};
 }
 assert.fail('pace did not finish');
}
const quant=(arr,q)=>arr.sort((a,b)=>a-b)[Math.floor((arr.length-1)*q)];
test('three 2 tap/s trajectories pay off after 75–125 seconds without a random tail',()=>{
 for(const [name,route] of Object.entries(trajectories)) {
   const r=Array.from({length:400},(_,i)=>run((Math.imul(i,2654435761))>>>0,route));
   const time=r.map(x=>x.seconds);
   const median=quant(time,.5),p90=quant(time,.9);
   assert.ok(r.every(x=>x.early<=9&&x.early<x.second&&x.second<x.seconds&&x.s.tier===6&&yieldOf(x.s)>=100));
   assert.ok(Math.min(...time)>=75&&Math.max(...time)<=125,name+': '+Math.min(...time)+'–'+Math.max(...time));
   log(name+': median '+median+'s / p90 '+p90+'s / range '+Math.min(...time)+'–'+Math.max(...time)+'s');
 }
});
test('later rarities require purchased title and advancing work; extras increase ore, not excavation shortcuts',()=>{
 let s=mine({...first(9),misses:PITY-1});
 assert.equal(s.rares,1);assert.equal(s.tier,2);assert.equal(yieldOf(s),6);
 for(let i=0;i<170;i++)s=mine(s);
 assert.equal(s.rares,1);assert.equal(s.work,0);
 s=buy(s,'shaft');assert.equal(s.shaft,1);
 let a={...s,miners:1},b={...s,miners:4};
 a=tick(a,30);b=tick(b,30);
 assert.equal(a.work,30);assert.equal(b.work,30);assert.ok(b.coins>a.coins);
 s={...s,work:shafts[1].work-1};s=mine(s);
 assert.equal(s.rares,2);assert.equal(s.shaft,1);assert.equal(s.work,0);
});
test('tappable UI preserves progress until reset is confirmed, without external resources',()=>{
 const nodes=new Map();
 const node=id=>{
   if(!nodes.has(id))nodes.set(id,{
     textContent:'',open:false,
     addEventListener(name,fn){assert.ok(['click','close'].includes(name));this[name+'Handler']=fn;},
     click(){this.clickHandler();},
     showModal(){assert.equal(id,'restart-dialog');this.open=true;},
     close(){assert.equal(id,'restart-dialog');this.open=false;this.closeHandler();},
     focus(){this.focused=true;},
   });
   return nodes.get(id);
 };
 runInNewContext(script,{document:{getElementById:node},crypto:{getRandomValues:()=>[123]},
   performance:{now:()=>0},setInterval:()=>{}});
 assert.equal(node('shaft').disabled,true);
 for(let i=0;i<25;i++)node('mine').click();
 assert.equal(node('shaft').disabled,false);
 node('shaft').click();assert.match(node('shaft').textContent,/掘削中/);
 const before=node('shaft').textContent;
 node('restart-confirm').click();assert.equal(node('shaft').textContent,before);
 node('restart').click();assert.equal(node('restart-dialog').open,true);
 assert.equal(node('restart-cancel').focused,true);assert.equal(node('shaft').textContent,before);
 node('restart-cancel').click();assert.equal(node('restart-dialog').open,false);
 assert.equal(node('shaft').textContent,before);
 node('restart').click();node('restart-confirm').click();
 assert.equal(node('restart-dialog').open,false);assert.equal(node('shaft').disabled,true);
 assert.doesNotMatch(html,/<script[^>]+src=|<link\b|fetch\(|https?:\/\//);
});
