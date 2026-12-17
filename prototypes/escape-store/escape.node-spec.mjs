import { URL } from 'node:url';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
const {first,move,aligned}=runInNewContext(html.match(/<script id="game">([\s\S]*?)<\/script>/)[1]+'\n;({first,move,aligned});');
const play=(steps,s=first())=>steps.reduce((a,b)=>move(a,b).state,s);
const solution=['red','red','red','blue'];
test('mirrors, film, projector then secret latch are separate gated stages',()=>{
 const locked=play(['star','lamp','exit']);
 assert.equal(locked.cleared,false);assert.equal(locked.film,false);
 const light=play(solution);
 assert.equal(aligned(light),true);
 assert.equal(play(['exit'],light).cleared,false);
 const film=play(['star'],light);
 assert.equal(film.film,true);
 assert.equal(play(['red','lamp'],film).projected,false);
 const latch=play(['lamp'],film);
 assert.equal(latch.projected,true);assert.equal(latch.cleared,false);
 assert.equal(play(['exit'],latch).cleared,true);
});
test('clues journal deduplicates, hints escalate, and restart clears all state',()=>{
 let s=play(['sun','sun','pond','mat']);
 assert.equal(s.clues.length,3);
 const one=move(s,'hint');const two=move(one.state,'hint');
 assert.notEqual(one.text,two.text);
 s=play([...solution,'star','lamp','exit','restart'],two.state);
 assert.equal(s.clues.length,0);assert.equal(s.hint,0);assert.equal(s.cleared,false);
});
test('single file opens offline with touch-size buttons and no external requests',()=>{
 assert.match(html,/min-height:48px/);assert.match(html,/aria-live="polite"/);
 assert.doesNotMatch(html,/<script[^>]+src=|<link\b|fetch\(|https?:\/\//);
});
test('wired touch buttons reveal the illustrated latch, update live status and reset artwork',()=>{
 const nodes=new Map();
 const node=id=>{
   if(!nodes.has(id))nodes.set(id,{textContent:'',attr:{},setAttribute(key,v){this.attr[key]=v;},replaceChildren(){}});
   return nodes.get(id);
 };
 const buttons=Object.fromEntries(['exit','red','blue','star','lamp','restart'].map(action=>[
   action,{dataset:{action},addEventListener(k,cb){assert.equal(k,'click');this.click=cb;}},
 ]));
 const document={getElementById:node,querySelectorAll:()=>Object.values(buttons),
   createElement:()=>({}),body:{classList:{toggle(){}}}};
 runInNewContext(html.match(/<script id="game">([\s\S]*?)<\/script>/)[1],{document});
 for(const action of [...solution,'star','lamp','exit'])buttons[action].click();
 assert.equal(node('exit-mark').attr.opacity,'1');
 assert.match(node('message').textContent,/脱出成功/);
 buttons.restart.click();
 assert.equal(node('exit-mark').attr.opacity,'0');
});
