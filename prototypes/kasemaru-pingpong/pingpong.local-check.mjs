import process from 'node:process';
import { Buffer } from 'node:buffer';
import {URL} from "node:url";
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import {test} from 'node:test';
const html=readFileSync(process.env.PONG_HTML || new URL('./index.html',import.meta.url),'utf8');
const assetHashes=new Map(readFileSync(new URL('./assets.sha256',import.meta.url),'utf8').trim().split('\n').map(row=>row.split(/ +/).reverse()));
const tag=name=>html.split('<'+name+'>')[1].split('</'+name+'>')[0];
const {initial,serve,step,aim}=runInNewContext(tag('script')+'\n({initial,serve,step,aim})');
test('first serve returns from player and CPU remains speed capped',()=>{
 const s=initial();serve(s);
 for(let i=0;i<150;i++){const x=s.cx;aim(s,s.b?.x??240);step(s);assert(Math.abs(x-s.cx)<=2.60001);}
 assert(s.rally>0);
});
test('soft CPU is beatable by angled returns using only regular movement',()=>{
 const s=initial();
 for(let f=0;f<20000&&s.phase!=='done';f++){
  if(s.phase==='ready')serve(s);
  if(s.b?.dy>0)aim(s,s.b.x+(s.b.x<240?43:-43));
  step(s);
 }
 assert.equal(s.result,'player');assert.equal(s.player,3);assert.equal(s.cpu,0);
});
test('unattended player loses after three and replay initializes cleanly',()=>{
 const s=initial();aim(s,0);
 for(let i=0;i<3000&&s.phase!=='done';i++){if(s.phase==='ready')serve(s);step(s);}
 assert.equal(s.result,'cpu');assert.equal(s.cpu,3);assert.match(s.notice,/負け/);
 assert.equal(initial().cpu,0);
});
test('standalone CSP matches inline code and art hooks are local',()=>{
 for(const name of ['script','style'])assert(html.includes(createHash('sha256').update(tag(name)).digest('base64')));
 assert(html.includes("connect-src 'none'"));assert.doesNotMatch(html,/https?:|fetch\(/);
 assert.match(html,/data-asset="kasemaru-joy"/);assert.match(html,/data-asset="kasemaru-regret"/);
});
test('match point tells one slower return and the shown lane is defendable',()=>{
 for(const player of [0,1]){
  const s=initial();s.cpu=2;s.player=player;serve(s);
  assert.equal(s.tactic.target,player===0?104:376);
  // Exercise the fixed-tick contact surface just below the CPU's paddle.
  s.b={x:240,y:40,dx:0,dy:-4};step(s);
  assert.equal(s.tactic.used,true);
  assert.equal(s.b.dy,3.5);
  const target=s.tactic.target;
  aim(s,target);
  for(let f=0;f<100&&s.hits===0;f++)step(s);
  assert.equal(s.hits,1);
  assert.equal(s.cpu,2);
 }
});
test('approved faces are embedded and the short match has no save or network layer',()=>{
 for(const mood of ['joy','regret']){
  const match=html.match(new RegExp('data-asset="kasemaru-'+mood+'" src="data:image/webp;base64,([^"]+)"'));
  assert(match?.[1]);
  assert.equal(createHash('sha256').update(Buffer.from(match[1],'base64')).digest('hex'),assetHashes.get(mood+'.webp'));
 }
 assert.doesNotMatch(html,/localStorage|sessionStorage|indexedDB|document\.cookie|XMLHttpRequest|sendBeacon|WebSocket/);
 assert.match(html,/3点先取.*保存されません/);
});
