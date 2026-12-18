import test from 'node:test';
import assert from 'node:assert/strict';
import { createCatalog,key } from './catalog.mjs';

const fake = () => {
  const items = new Map();
  return { items, getItem: k=>items.get(k), setItem: (k,v)=>items.set(k,v) };
};
const active = {mode: 7,frame:{contentWindow: {}}};
const event = (id='miner-mogu') => ({
  origin:'null',source:active.frame.contentWindow,data:{type:'pico:collection-discovery',id},
});

test('exact shipped character starts hidden, unlocks once, and restores only in this storage',()=>{
  const storage=fake(), book=createCatalog(storage);
  const title = b=>b.snapshot().cards.find(c=>c.id==='miner-mogu').title;
  assert.equal(title(book),'？？？');
  assert.equal(book.snapshot().cards.length,7);
  assert.equal(book.discover(event(),active),true);
  assert.equal(book.discover(event(),active),false);
  assert.equal(title(book),'モグ');
  assert.equal(book.snapshot().count,1);
  assert.deepEqual(JSON.parse(storage.getItem(key)),['miner-mogu']);
  assert.equal(title(createCatalog(storage)),'モグ');
  assert.equal(title(createCatalog(fake())),'？？？');
});

test('inactive, wrong frame, origin, type, or sibling game cannot unlock',()=>{
  const storage=fake(), book=createCatalog(storage);
  assert.equal(book.discover(event(),null),false);
  assert.equal(book.discover({...event(),source:{}},active),false);
  assert.equal(book.discover({...event(),origin:'https://example.test'},active),false);
  assert.equal(book.discover({...event(),data:{id:'miner-mogu'}},active),false);
  assert.equal(book.discover(event('shadow-emblem'),active),false);
  assert.equal(book.snapshot().count,0);
  assert.equal(storage.getItem(key),undefined);
});

test('tool and hidden-discovery use the exact shipped game-to-card ownership',()=>{
  const book=createCatalog(fake());
  assert.equal(book.discover(event('store-tool'),{...active,mode:4}),true);
  assert.equal(book.discover(event('shadow-emblem'),{...active,mode:8}),true);
  assert.deepEqual(book.snapshot().cards.filter(c=>c.discovered).map(c=>c.title),['星のフィルム','石室の紋章']);
});

test('malformed records do not show secret labels; full storage is non-fatal',()=>{
  const storage=fake();
  storage.setItem(key,JSON.stringify(['invalid','__proto__','miner-mogu','miner-mogu',{}]));
  assert.equal(createCatalog(storage).snapshot().count,1);
  storage.setItem(key,'not-json');
  assert.equal(createCatalog(storage).snapshot().count,0);
  const book=createCatalog({ getItem:()=>null,setItem:()=>{throw Error('storage full');} });
  assert.equal(book.discover(event(),active),true);
  assert.equal(book.snapshot().count,1);
});

test('sequential discoveries from two already-open tabs keep both records',()=>{
  const storage=fake();
  const first=createCatalog(storage), second=createCatalog(storage);
  const baker={mode:6,frame:{contentWindow:{}}};
  const oven={origin:'null',source:baker.frame.contentWindow,data:{type:'pico:collection-discovery',id:'baker-cat'}};
  assert.equal(first.discover(event(),active),true);
  assert.equal(second.discover(oven,baker),true);
  assert.equal(createCatalog(storage).snapshot().count,2);
  assert.equal(first.snapshot().count,2);
  assert.equal(first.discover(oven,baker),false);
});
