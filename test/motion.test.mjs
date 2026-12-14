import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffFrames, meanLuma } from '../js/motion.js';

function frame(w, h, fill = 50) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < d.length; i += 4) { d[i] = d[i + 1] = d[i + 2] = fill; d[i + 3] = 255; }
  return d;
}
function paint(d, w, x0, y0, x1, y1, v) {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = (y * w + x) * 4; d[i] = d[i + 1] = d[i + 2] = v;
  }
}

test('identical frames have no motion', () => {
  const a = frame(64, 48), b = frame(64, 48);
  const r = diffFrames(a, b, 64, 48);
  assert.equal(r.ratio, 0);
  assert.equal(r.bbox, null);
  assert.equal(r.lightChange, false);
});

test('changed block gives bbox around it', () => {
  const a = frame(64, 48), b = frame(64, 48);
  paint(b, 64, 10, 10, 30, 30, 200);
  const r = diffFrames(a, b, 64, 48);
  assert.ok(r.ratio > 0.1 && r.ratio < 0.2);
  assert.deepEqual(r.bbox, { x: 10, y: 10, w: 20, h: 20 });
  assert.equal(r.cx, 20); assert.equal(r.cy, 20);
  assert.equal(r.lightChange, false);
});

test('whole-frame change is a light change', () => {
  const a = frame(64, 48, 50), b = frame(64, 48, 10);
  const r = diffFrames(a, b, 64, 48);
  assert.equal(r.lightChange, true);
});

test('small noise below pixel threshold is ignored', () => {
  const a = frame(64, 48, 50), b = frame(64, 48, 55);
  assert.equal(diffFrames(a, b, 64, 48).ratio, 0);
});

test('meanLuma', () => {
  assert.equal(Math.round(meanLuma(frame(8, 8, 100))), 100);
});
