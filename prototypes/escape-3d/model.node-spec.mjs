import test from 'node:test';import assert from 'node:assert/strict';import{initial,rotate,shadow,tip,lamp,lit,action,emblemVisible,collectEmblem}from'./model.mjs';
test('two geometric endpoints and lamp unlock door, wrong angle does not',()=>{const s=initial();action(s,'lamp');action(s,'door');assert.equal(s.won,false);for(let i=0;i<3;i++)rotate(s,1);action(s,'select');rotate(s,-1);rotate(s,-1);assert.equal(lit(s),true);action(s,'lamp');action(s,'door');assert.equal(s.won,false);action(s,'lamp');action(s,'door');assert.equal(s.won,true);rotate(s,1);assert.deepEqual(s.statues,[3,6]);});
test('shadow projects onto wall in one valid and one invalid case',()=>{assert.deepEqual(shadow([1,1,2],[0,0,4]),[2,2,0.012]);assert.equal(shadow([0,0,5],lamp),null);for(let k=0;k<2;k++)assert.equal(new Set(Array.from({length:8},(_,i)=>JSON.stringify(shadow(tip(k,i),lamp)))).size,8);});

test('optional emblem is hidden before win and only collectable at a left angle once',()=>{
 const s=initial(); action(s,'lamp');
 assert.equal(collectEmblem(s,-.4),false);
 s.statues=[3,6]; action(s,'door'); assert.equal(s.won,true);
 for(const a of [0,.42,-.31,-.59,NaN]) assert.equal(emblemVisible(s,a),false);
 assert.equal(emblemVisible(s,-.32),true); assert.equal(collectEmblem(s,-.4),true);
 assert.equal(emblemVisible(s,-.4),false); assert.equal(collectEmblem(s,-.4),false);
 assert.equal(initial().emblem,false);
});
