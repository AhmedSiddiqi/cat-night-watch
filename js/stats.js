// Pure night-summary maths. Events: { t, kind: 'motion'|'sound'|'gap', cat, cx, cy } with cx/cy in 0..1.

const MIN = 60e3;
const SPELL_GAP = 5 * MIN;

const isMotion = (e) => e.kind === 'motion';

export function spellsOf(events) {
  const m = events.filter(isMotion).sort((a, b) => a.t - b.t);
  const spells = [];
  for (const e of m) {
    const last = spells[spells.length - 1];
    if (last && e.t - last.end <= SPELL_GAP) last.end = e.t;
    else spells.push({ start: e.t, end: e.t });
  }
  return spells;
}

export function summarizeNight(night, events) {
  const motion = events.filter(isMotion);
  const spells = spellsOf(events);
  const spellMin = spells.map((s) => Math.max(1, Math.round((s.end - s.start) / MIN)));
  const hours = new Map();
  for (const e of motion) {
    const h = new Date(e.t).getHours();
    hours.set(h, (hours.get(h) || 0) + 1);
  }
  let busiestHour = null, best = 0;
  for (const [h, n] of hours) if (n > best) { best = n; busiestHour = h; }
  const times = motion.map((e) => e.t);
  return {
    watchedMin: Math.round(((night.end ?? Date.now()) - night.start) / MIN),
    activeMin: spellMin.reduce((a, b) => a + b, 0),
    spells: spells.length,
    longestSpellMin: spellMin.length ? Math.max(...spellMin) : 0,
    busiestHour,
    firstSeen: times.length ? Math.min(...times) : null,
    lastSeen: times.length ? Math.max(...times) : null,
    catEvents: motion.filter((e) => e.cat).length,
    motionEvents: motion.length,
    sounds: events.filter((e) => e.kind === 'sound').length,
    gaps: events.filter((e) => e.kind === 'gap').length,
  };
}

export function activityBuckets(night, events, minutes = 10) {
  const size = minutes * MIN;
  const end = night.end ?? Date.now();
  const n = Math.max(1, Math.ceil((end - night.start) / size));
  const b = new Array(n).fill(0);
  for (const e of events) {
    if (!isMotion(e)) continue;
    const i = Math.min(n - 1, Math.max(0, Math.floor((e.t - night.start) / size)));
    b[i]++;
  }
  return b;
}

export function heatGrid(events, cols = 16, rows = 12) {
  const g = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (const e of events) {
    if (!isMotion(e)) continue;
    const c = Math.min(cols - 1, Math.max(0, Math.floor(e.cx * cols)));
    const r = Math.min(rows - 1, Math.max(0, Math.floor(e.cy * rows)));
    g[r][c]++;
  }
  return g;
}
