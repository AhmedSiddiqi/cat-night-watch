import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeNight, activityBuckets, heatGrid } from '../js/stats.js';

const H = 3600e3, M = 60e3;
const start = Date.UTC(2026, 11, 14, 12); // fixed instant
const night = { start, end: start + 2 * H };
const ev = (t, extra = {}) => ({ t: start + t, kind: 'motion', cat: true, cx: 0.5, cy: 0.5, ...extra });

test('events 1 min apart form one spell, 15 min apart form two', () => {
  const s = summarizeNight(night, [ev(0), ev(1 * M), ev(2 * M), ev(17 * M)]);
  assert.equal(s.spells, 2);
  assert.equal(s.longestSpellMin, 2);
  assert.equal(s.watchedMin, 120);
  assert.equal(s.firstSeen, start);
  assert.equal(s.lastSeen, start + 17 * M);
  assert.equal(s.catEvents, 4);
});

test('sound events do not count as activity', () => {
  const s = summarizeNight(night, [ev(0, { kind: 'sound' })]);
  assert.equal(s.spells, 0);
  assert.equal(s.activeMin, 0);
  assert.equal(s.sounds, 1);
});

test('empty night', () => {
  const s = summarizeNight(night, []);
  assert.equal(s.activeMin, 0);
  assert.equal(s.spells, 0);
  assert.equal(s.busiestHour, null);
  assert.equal(s.firstSeen, null);
});

test('busiest hour is the hour with most events', () => {
  const s = summarizeNight(night, [ev(5 * M), ev(65 * M), ev(70 * M)]);
  assert.equal(s.busiestHour, new Date(start + 60 * M).getHours());
});

test('activity buckets count = night length / 10 min', () => {
  const b = activityBuckets(night, [ev(0), ev(5 * M), ev(25 * M)]);
  assert.equal(b.length, 12);
  assert.equal(b[0], 2);
  assert.equal(b[2], 1);
});

test('heat grid places events', () => {
  const g = heatGrid([ev(0, { cx: 0, cy: 0 }), ev(0, { cx: 0.99, cy: 0.99 })], 4, 3);
  assert.equal(g[0][0], 1);
  assert.equal(g[2][3], 1);
});
