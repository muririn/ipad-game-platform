import test from 'node:test';import assert from 'node:assert/strict';
import{create,layout,pace,serve,step,next,upgrade,H,stageNoDown,LIMIT}from'./waves.mjs';
function clear(s){s.blocks.forEach(b=>b.hp=0);step(s);}
test('eight deterministic stages and challenge escalation',()=>{const s=create();for(let w=1;w<=LIMIT;w++){assert.deepEqual(s.blocks,layout(w));assert.equal(s.stage,w);serve(s);clear(s);assert.equal(s.phase,w===LIMIT?'victory':'clear');if(w<LIMIT){assert.ok(pace(w+1)>pace(w));assert.ok(next(s,'multi'));assert.equal(s.lives,3);}}});
test('last actual brick contact and 100 points trigger clear',()=>{const s=create();serve(s);s.blocks=[{x:20,y:20,hp:1,maxHp:1}];s.balls=[{x:30,y:44,vx:0,vy:-4}];step(s);assert.equal(s.phase,'clear');assert.equal(s.score,100);});
test('multiball, shield consumes only once, wide expires',()=>{const s=create();serve(s);upgrade(s,'multi');assert.equal(s.balls.length,2);upgrade(s,'catch');for(const b of s.balls)b.y=H+30;step(s);assert.equal(s.phase,'ready');assert.equal(s.lives,3);serve(s);s.balls[0].y=H+30;step(s);assert.equal(s.lives,2);s.phase='playing';s.balls=[{x:100,y:120,vx:0,vy:0}];upgrade(s,'wide');assert.equal(s.width,154);s.tick=s.wideUntil-1;step(s);assert.equal(s.width,104);});
test('invalid transitions do not mutate state',()=>{const s=create();assert.equal(next(s,'wide'),false);assert.equal(upgrade(s,'bogus'),false);assert.equal(s.stage,1);});
test('first wave is compact; stalled late bricks move without a free hit',()=>{
  const s=create();
  assert.equal(s.blocks.length,5);
  assert.ok(layout(2).length>s.blocks.length);
  serve(s);
  s.blocks=[{x:20,y:20,hp:2,maxHp:2}];
  s.balls=[{x:100,y:315,vx:0,vy:0}];
  s.tick=298;
  step(s);
  assert.equal(s.blocks[0].y,20);
  step(s);
  assert.equal(s.blocks[0].y,145);
  assert.equal(s.blocks[0].hp,2);
  assert.equal(s.score,0);
  assert.equal(s.phase,'playing');
  assert.equal(s.balls[0].x,100);
});

test('optional no-down award appears only on stage clear, ignores shields, and resets per stage',()=>{
 const s=create();serve(s);assert.equal(stageNoDown(s),false);
 s.balls[0].y=H+30;step(s);assert.equal(s.lives,2);serve(s);clear(s);
 assert.equal(stageNoDown(s),false);next(s,'catch');serve(s);
 s.balls[0].y=H+30;step(s);assert.equal(s.lives,2);serve(s);clear(s);
 assert.equal(stageNoDown(s),true);
 while(s.stage<LIMIT){next(s,'wide');assert.equal(stageNoDown(s),false);serve(s);clear(s);}
 assert.equal(s.phase,'victory');assert.equal(stageNoDown(s),true);
});

test('late stages remix positions and increase speed gently without adding total hit load beyond stage 5',()=>{
 const budget=layout(5).reduce((a,b)=>a+b.hp,0);
 for(const stage of [6,7,8]){
   const board=layout(stage);
   assert.notDeepEqual(board.map(b=>[b.x,b.y]),layout(stage-1).map(b=>[b.x,b.y]));
   assert(pace(stage)-pace(stage-1)<=0.25);
   assert(board.reduce((a,b)=>a+b.hp,0)<=budget);
 }
});

test('first stage telegraphs paddle return, damage, drop, and collection without changing scoring',()=>{
 const s=create(), events=[]; const emit=(...e)=>events.push(e);
 serve(s);s.balls=[{x:s.paddle+16,y:364,vx:0,vy:4}];step(s,emit);
 assert.equal(events[0][0],'return');assert(s.balls[0].vy<0);
 for(const k of s.blocks.slice(0,3)){s.balls=[{x:k.x+8,y:k.y+23,vx:0,vy:-4}];step(s,emit);}
 assert.equal(s.score,300);assert.equal(s.drops[0].kind,'wide');
 s.drops[0].x=s.paddle;s.drops[0].y=361;s.balls=[{x:400,y:200,vx:0,vy:0}];step(s,emit);
 assert(events.some(e=>e[0]==='item'));assert.equal(s.width,154);
});
