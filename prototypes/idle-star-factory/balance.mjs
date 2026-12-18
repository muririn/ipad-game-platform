import {URL} from 'node:url';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
const block=html.match(/<script id="game">([\s\S]*?)<\/script>/);
if(!block)throw new Error('Missing pinned star factory engine');
export const {initial,evolve,rate,TARGET,multiplier,world,arrival,reachable}=runInNewContext(block[1]+'\n({initial,evolve,rate,TARGET,multiplier,world,arrival,reachable})');
export function simulate(mode, cap=2000){
 let s=initial(), ignition=null, high=null, engine=null;
 for(let t=1;t<=cap;t++){
  if(!mode.startsWith('passive')||t<=4){s=evolve(evolve(s,'tap'),'tap');}
  s=evolve(s,'tick',1);
  if(mode==='tap'){s=evolve(s,'ignite');}
  else if(['lean','growth','early-lens','passive-managed'].includes(mode)){
   if(!s.generators)s=evolve(s,'buy');
   if(mode==='growth'&&!s.ignited&&s.generators<3)s=evolve(s,'buy');
   if(mode==='early-lens'&&!s.ignited&&s.dust>=135&&s.lens===0)s=evolve(s,'lens');
   s=evolve(s,'ignite');
   if(s.ignited&&s.generators<4)s=evolve(s,'buy');
   if(s.ignited&&s.lens<2)s=evolve(s,'lens');
  }else if(!s.generators)s=evolve(s,'buy');
  if(engine===null&&s.generators)engine=t;
  if(ignition===null&&s.ignited)ignition=t;
  if(high===null&&multiplier(s)===100)high=t;
  if(s.dust>=TARGET)return {mode,engine,ignition,high,galaxy:t};
 }
 return {mode,engine,ignition,high,galaxy:null,dust:Math.floor(s.dust)};
}
