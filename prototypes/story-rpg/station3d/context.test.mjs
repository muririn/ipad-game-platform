import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { expect, test } from 'vitest';

const source = readFileSync(new URL('./game.js', import.meta.url), 'utf8');
const markup = readFileSync(new URL('./template.html', import.meta.url), 'utf8');

function run(mode) {
  const elements = new Map();
  let requested = 0;
  function get(id) {
    if (!elements.has(id)) {
      elements.set(id, {
        hidden: true,
        addEventListener() {},
        dataset: {},
        clientWidth: 820,
        clientHeight: 1180,
        getContext() {
          if (mode === 'throw') throw new Error('synthetic context acquisition failure');
          return mode === 'normal' ? { setTransform() {} } : null;
        },
      });
    }
    return elements.get(id);
  }
  runInNewContext(source, {
    document: { getElementById: get, addEventListener() {} },
    requestAnimationFrame() { requested++; },
    addEventListener() {},
    matchMedia() { return { matches: false }; },
    devicePixelRatio: 2,
  });
  return { begin: get('begin'), quest: get('quest'), requested };
}

test('standalone station markup has a startup canvas and visible-error controls', () => {
  expect(markup).toMatch(/<canvas[^>]*\bid="world"/u);
  expect(markup).toMatch(/<button[^>]*\bid="begin"/u);
  expect(markup).toMatch(/<p[^>]*\bid="quest"[^>]*aria-live="polite"/u);
});

test.each(['throw', 'null'])('station offers visible failure instead of dead-start when canvas is %s', mode => {
  const { begin, quest, requested } = run(mode);
  expect(begin.disabled).toBe(true);
  expect(quest.hidden).toBe(false);
  expect(quest.textContent).toMatch(/描画できません/u);
  expect(requested).toBe(0);
});

test('valid canvas queues one first frame and leaves Start available', () => {
  const { begin, requested } = run('normal');
  expect(begin.disabled).not.toBe(true);
  expect(requested).toBe(1);
});

test('waits to paint until the station canvas has a real size without forking RAF', () => {
  const frames = [];
  const nodes = new Map();
  let resize;
  let paints = 0;
  const noop = () => {};
  const ctx = {
    setTransform: noop,
    createLinearGradient: () => ({ addColorStop: noop }),
    fillRect: () => { paints++; },
    beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop, fill: noop,
  };
  const world = { clientWidth: 0, clientHeight: 844, getContext: () => ctx };
  const get = id => {
    if (id === 'world') return world;
    if (!nodes.has(id)) nodes.set(id, { dataset: {}, addEventListener: noop });
    return nodes.get(id);
  };
  runInNewContext(source, {
    document: { getElementById: get, addEventListener: noop },
    requestAnimationFrame: cb => frames.push(cb),
    addEventListener: (kind, cb) => { if (kind === 'resize') resize = cb; },
    matchMedia: () => ({ matches: false }),
    devicePixelRatio: 1,
  });
  function frame(time) {
    expect(frames).toHaveLength(1);
    frames.shift()(time);
    expect(frames).toHaveLength(1);
  }
  frame(16);
  expect(paints).toBe(0);
  world.clientWidth = 390;
  world.clientHeight = 0;
  resize();
  frame(32);
  expect(paints).toBe(0);
  world.clientHeight = 844;
  resize();
  frame(48);
  expect(paints).toBe(1);
});
