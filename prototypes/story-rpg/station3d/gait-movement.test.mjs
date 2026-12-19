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
