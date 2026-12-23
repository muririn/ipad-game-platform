import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import { test } from 'vitest';
import { URL } from 'node:url';
import {Script} from 'node:vm';

const source = readFileSync(new URL('./game.js', import.meta.url), 'utf8');
const extract = (name) => {
  const match = source.match(new RegExp('^function ' + name + '\\([\\s\\S]*?^}', 'm'));
  assert.ok(match);
  return match[0];
};
const tick = new Script(extract('tick') + '\n;tick(now);');
function move({now = 16, state = 'play', free = () => true, axis = [1, 0]} = {}) {
  const c = {now, last: 0, state, free, axis, pressed: new Set(), P: {x: 0, z: 0},
    moving: 2, block: 0, stationInside: false, stationBlend: 0, reduced: false,
    hud() {}, render() {}, requestAnimationFrame() {}};
  tick.runInNewContext(c);
  return c;
}
test('advance gait on actual movement but stop against a wall, without time, or without input', () => {
  const open = move();
  assert.ok(open.P.x > 0 && open.moving > 2);
  const wall = move({free: () => false});
  assert.equal(wall.P.x, 0);
  assert.equal(wall.moving, 0);
  assert.equal(move({now: 0}).moving, 0);
  assert.equal(move({axis: [0, 0]}).moving, 0);
  assert.ok(move({axis: [1, 1], free: (x) => x === 0}).P.z > 0);
});
test('clearing controls when a dialog opens resets gait immediately', () => {
  const clear = source.match(/^function clear\([^\n]*$/m)?.[0];
  assert.ok(clear);
  const c = {moving: 2, drag: 1, axis: [1, 0], pressed: new Set(['d']),
    nub: {style: {setProperty() {}}}};
  new Script(clear + '\n;clear();').runInNewContext(c);
  assert.equal(c.moving, 0);
  assert.equal(c.pressed.size, 0);
});
test('alternate feet with one planted, keep upper body steady, and honor reduced motion', () => {
  const draw = new Script(extract('person') + '\n;person(10,20,kind,face,walk);');
  function capture(walk, reduced = false, face = 1, kind = 'hero') {
    const boxes = [];
    draw.runInNewContext({kind, face, walk, reduced,
      box: (...args) => boxes.push(args), emitYui: () => boxes.push('yui')});
    return boxes;
  }
  const rest = capture(0), a = capture(Math.PI / 2), b = capture(Math.PI * 1.5);
  assert.equal(Math.min(a[0][1], a[1][1]), 0);
  assert.ok(a[1][1] > 0.05 && b[0][1] > 0.05);
  assert.deepEqual(a.slice(2), rest.slice(2));
  assert.deepEqual(capture(Math.PI / 2, true), rest);
  assert.deepEqual(capture(Math.PI / 2, false, 1, 'yui'), ['yui']);
  assert.ok(capture(Math.PI / 2, false, -1)[1][2] < 20 && a[1][2] > 20);
});

function pointerPad(capture) {
  const touch = source.match(/^const pressed=new Set\(\);let drag=null,axis=\[0,0\];\n[\s\S]*?(?=^const navKeys=)/m);
  assert.ok(touch, 'station input handlers');
  const position = new Map();
  const pad = {getBoundingClientRect: () => ({left: 0, top: 0, width: 100, height: 100})};
  if (capture) pad.setPointerCapture = capture;
  const context = {state: 'play', moving: 2, pad,
    nub: {style: {setProperty: (key, value) => position.set(key, value)}}};
  new Script(touch[0] + '\n;globalThis.snapshot=()=>({drag,axis});').runInNewContext(context);
  return {pad, position, snapshot() {
    const {drag, axis} = context.snapshot();
    return [drag, ...axis];
  }};
}
const pointer = (pointerId, clientX=100, clientY=50) => ({pointerId, clientX, clientY});

test('capture failure leaves the pad free for the next finger', () => {
  const p = pointerPad((id) => { if (id === 1) throw Error('pointer no longer active'); });
  p.pad.onpointerdown(pointer(1));
  assert.deepEqual(p.snapshot(), [null,0,0]);
  assert.equal(p.position.size, 0, 'failed capture did not move the pad');
  p.pad.onpointerdown(pointer(2));
  assert.deepEqual(p.snapshot(), [2,1,0]);
  p.pad.onpointermove(pointer(1,0));
  p.pad.onpointerup(pointer(1));
  p.pad.onpointercancel(pointer(1));
  assert.deepEqual(p.snapshot(), [2,1,0]);
  p.pad.onpointermove(pointer(2,0));
  assert.deepEqual(p.snapshot(), [2,-1,0]);
  p.pad.onlostpointercapture(pointer(2));
  assert.deepEqual(p.snapshot(), [null,0,0]);
  assert.equal(p.position.get('--jx'), '0px');
});

test('uses normal press and cancel when pointer capture is unavailable', () => {
  const p = pointerPad();
  p.pad.onpointerdown(pointer(1));
  p.pad.onpointerdown(pointer(2,0));
  assert.deepEqual(p.snapshot(), [1,1,0]);
  p.pad.onpointercancel(pointer(1));
  assert.deepEqual(p.snapshot(), [null,0,0]);
  p.pad.onpointerdown(pointer(3,0));
  assert.deepEqual(p.snapshot(), [3,-1,0]);
  p.pad.onpointerup(pointer(3));
  assert.deepEqual(p.snapshot(), [null,0,0]);
});
