import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { expect, test } from 'vitest';
import { fileURLToPath, URL } from 'node:url';

const cwd = fileURLToPath(new URL('.', import.meta.url));
const fixture = String.raw`
from base64 import b64encode
import json
import re
from unittest.mock import patch
from compose import recover, standalone
from candidate_mount import _csp_token, with_mount_rollback
from candidate_profile import CandidateProducer

baseline = ('<!doctype html><html><head><meta http-equiv="Content-Security-Policy" '
            'content="script-src none; style-src none;"><style></style></head><body>'
            '<main><button id="confirm-new"></button></main></body></html>')
images = (b"synthetic-1", b"synthetic-2", b"synthetic-3")
portrait_data = {key: "data:image/webp;base64," + b64encode(raw).decode()
                 for key, raw in zip(("normal", "happy", "worried"), images, strict=True)}
producer = CandidateProducer("synthetic", lambda b, p: standalone(b).encode(),
                             lambda b, s, p: recover(b.decode(), s.decode()).encode())
with patch("compose.portraits", return_value=portrait_data):
    station = producer.standalone(baseline.encode(), images)
    before = producer.recover(baseline.encode(), station, images)
    after = with_mount_rollback(producer).recover(baseline.encode(), station, images)
drift = []
for sample in (before.replace(b'id="station-mount"', b'id="unknown"'),
               before.replace(b'watcher.observe(host)', b'watcher.observe(null)'),
               before.replace(b"</body>", b'<script id="station-mount"></script></body>')):
    try:
        with_mount_rollback(CandidateProducer("synthetic", producer.standalone, lambda *_: sample)
                            ).recover(baseline.encode(), station, images)
    except ValueError:
        drift.append(True)
extract = lambda html: re.search(rb'<script id="station-mount">(.*?)</script>', html, flags=re.S)[1].decode()
def strip(html):
    source = extract(html)
    return html.replace(source.encode(), b"").replace(_csp_token(source).encode(), b"")
print(json.dumps(dict(before=extract(before), after=extract(after), drift=drift,
                      same_rest=strip(before) == strip(after))))
`;

function sandbox(source) {
  const active = new Set();
  const watching = new Set();
  const frames = new Map();
  const observers = [];
  let mode = '';
  let handle = 0;
  let resizeCalls = 0;
  const listen = (type, fn, options) => {
    const entry = { type, fn };
    active.add(entry);
    options?.signal.addEventListener('abort', () => active.delete(entry), { once: true });
  };
  const window = { addEventListener: listen };
  const globals = {
    window, AbortController: globalThis.AbortController,
    devicePixelRatio: 1, matchMedia: () => ({ matches: true }),
    document: {
      addEventListener: listen,
      getElementById: () => ({ content: { cloneNode() {} } }),
    },
    ResizeObserver: class {
      constructor(callback) { this.callback = callback; observers.push(this); }
      observe() {
        watching.add(this);
        if (mode === 'observe') throw new Error('observe');
      }
      disconnect() { watching.delete(this); }
    },
    requestAnimationFrame(fn) { const id = handle++; frames.set(id, fn); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
  };
  vm.runInNewContext(source, globals);
  return {
    mount(fail) {
      mode = fail;
      const nodes = new Map();
      const host = { attachShadow: () => ({
        append() {},
        getElementById(id) {
          if (!nodes.has(id)) nodes.set(id, {
            dataset: {}, style: { setProperty() {} }, addEventListener: listen,
            clientWidth: 390, clientHeight: 844,
            getContext: () => ({ setTransform() { resizeCalls++; if (mode === 'resize') throw new Error('resize'); } }),
          });
          return nodes.get(id);
        },
      }) };
      return window.mountStation192(host, () => {}, () => {});
    },
    stats: () => [active.size, watching.size, frames.size],
    staleCallbacks() { for (const observer of observers) observer.callback(); },
    resizeCalls: () => resizeCalls,
  };
}

test('Station generated mount rolls back two failed launches and disposes one healthy retry', () => {
  const result = spawnSync('python3', ['-B', '-c', fixture], { cwd, encoding: 'utf8', timeout: 10000 });
  expect(result.status, result.error?.message ?? result.stderr).toBe(0);
  const { before, after, drift, same_rest } = JSON.parse(result.stdout);
  expect(drift).toEqual([true, true, true]);
  expect(same_rest).toBe(true);
  const red = sandbox(before);
  expect(() => red.mount('observe')).toThrow('observe');
  expect(red.stats()).toEqual([1, 1, 0]);
  expect(() => red.mount('resize')).toThrow('resize');
  expect(red.stats()).toEqual([2, 2, 0]);

  const fixed = sandbox(after);
  for (const phase of ['observe', 'resize']) {
    expect(() => fixed.mount(phase)).toThrow(phase);
    expect(fixed.stats()).toEqual([0, 0, 0]);
  }
  const dispose = fixed.mount('');
  expect(fixed.stats()).toEqual([6, 1, 1]);
  dispose();
  dispose();
  expect(fixed.stats()).toEqual([0, 0, 0]);
  const last = fixed.resizeCalls();
  fixed.staleCallbacks();
  expect(fixed.resizeCalls()).toBe(last);
});
