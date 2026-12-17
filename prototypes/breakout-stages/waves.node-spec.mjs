import test from 'node:test';import assert from 'node:assert/strict';
import{create,layout,pace,serve,step,next,upgrade,H}from'./waves.mjs';
function clear(s){s.blocks.forEach(b=>b.hp=0);step(s);}
test('five deterministic stages and challenge escalation',()=>{const s=create();for(let w=1;w<=5;w++){assert.deepEqual(s.blocks,layout(w));assert.equal(s.stage,w);serve(s);clear(s);assert.equal(s.phase,w===5?'victory':'clear');if(w<5){assert.ok(pace(w+1)>pace(w));assert.ok(next(s,'multi'));assert.equal(s.lives,3);}}});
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
