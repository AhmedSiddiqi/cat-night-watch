// Morning recap rendering.
import * as db from './store.js';
import { summarizeNight, activityBuckets, heatGrid } from './stats.js';

const fmtTime = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const fmtHour = (h) => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' });
const fmtDur = (min) => (min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${min} min`);
const nightDate = (t) => new Date(t - 6 * 3600e3).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' });
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const urls = [];
const objURL = (blob) => { const u = URL.createObjectURL(blob); urls.push(u); return u; };
export function releaseURLs() { while (urls.length) URL.revokeObjectURL(urls.pop()); }

export function headline(s) {
  if (!s.motionEvents) return 'A quiet night. Nothing moved in view.';
  const who = s.catEvents ? 'She' : 'Something';
  const times = s.spells === 1 ? 'once' : `${s.spells} times`;
  let line = `${who} was up ${times}, about ${fmtDur(s.activeMin)} of activity in total.`;
  if (s.busiestHour !== null) line += ` Busiest around ${fmtHour(s.busiestHour)}.`;
  return line;
}

export async function nightLine(n) {
  const s = summarizeNight(n, await db.eventsFor(n.id));
  return { title: nightDate(n.start), sub: `${fmtTime(n.start)} – ${n.end ? fmtTime(n.end) : 'now'} · ${headline(s)}`, s };
}

export async function renderReport(el, nightId) {
  releaseURLs();
  const night = await db.getNight(nightId);
  if (!night) { el.innerHTML = '<p class="muted">That night was deleted.</p>'; return; }
  const events = await db.eventsFor(nightId);
  const s = summarizeNight(night, events);
  const buckets = activityBuckets(night, events, 10);
  const clips = events.filter((e) => e.clipId);

  el.innerHTML = `
    <header class="report-head">
      <a href="#/" class="back" aria-label="Back">‹ All nights</a>
      <h1>${esc(nightDate(night.start))}</h1>
      <p class="muted">${fmtTime(night.start)} – ${fmtTime(night.end ?? Date.now())} · watched ${fmtDur(s.watchedMin)}</p>
      <p class="headline">${esc(headline(s))}</p>
      ${night.interrupted ? '<p class="note">The app closed before you pressed Stop, so this night may be cut short.</p>' : ''}
      ${s.gaps ? `<p class="note">The app was in the background ${s.gaps === 1 ? 'once' : s.gaps + ' times'}, so it missed those moments (shown as grey on the chart).</p>` : ''}
      ${night.recogniser === false ? '<p class="note">The cat recogniser couldn’t load, so this night counts any movement.</p>' : ''}
    </header>

    <section class="tiles">
      ${tile('Active', fmtDur(s.activeMin))}
      ${tile('Times up', s.spells)}
      ${tile('Longest spell', s.longestSpellMin ? fmtDur(s.longestSpellMin) : '–')}
      ${tile('Busiest hour', s.busiestHour === null ? '–' : fmtHour(s.busiestHour))}
      ${tile('First seen', s.firstSeen ? fmtTime(s.firstSeen) : '–')}
      ${tile('Last seen', s.lastSeen ? fmtTime(s.lastSeen) : '–')}
      ${tile('Noises', s.sounds)}
      ${tile('Clips', clips.length)}
    </section>

    ${clips.length ? `<button class="btn primary wide" id="highlights">▶ Play highlights (${clips.length} clips)</button>` : ''}

    <section class="card">
      <h2>Activity through the night</h2>
      <div class="chart" role="img" aria-label="Movement per 10 minutes">${chartHTML(night, buckets, events)}</div>
      <div class="chart-axis">${axisHTML(night, buckets.length)}</div>
    </section>

    ${night.still && s.motionEvents ? `
    <section class="card">
      <h2>Favourite spots</h2>
      <div class="heat"><img src="${night.still}" alt="The room" class="bright"><canvas id="heatcv"></canvas></div>
    </section>` : ''}

    <section class="card">
      <div class="row between"><h2>Timeline</h2>
        <label class="toggle"><input type="checkbox" id="catOnly"> Cat only</label></div>
      <ol class="timeline" id="timeline"></ol>
    </section>

    <div class="row between foot">
      <label class="toggle"><input type="checkbox" id="brighten" checked> Brighten dark pictures</label>
      <button class="btn danger" id="del">Delete this night</button>
    </div>`;

  if (night.still && s.motionEvents) drawHeat(el.querySelector('#heatcv'), heatGrid(events, 16, 12));

  const tl = el.querySelector('#timeline');
  const drawTimeline = () => {
    const catOnly = el.querySelector('#catOnly').checked;
    const list = events.filter((e) => !catOnly || e.cat);
    tl.innerHTML = list.length ? list.map(evHTML).join('') : '<li class="muted">Nothing to show.</li>';
    tl.querySelectorAll('img[data-snap]').forEach(async (img) => {
      const m = await db.getMedia(+img.dataset.snap);
      if (m?.blob) img.src = objURL(m.blob);
    });
  };
  drawTimeline();
  el.querySelector('#catOnly').onchange = drawTimeline;
  tl.onclick = (e) => {
    const li = e.target.closest('[data-clip]');
    if (li) playClips([+li.dataset.clip]);
  };
  el.querySelector('#highlights')?.addEventListener('click', () => playClips(clips.map((e) => e.clipId)));
  const brighten = el.querySelector('#brighten');
  const applyBright = () => document.body.classList.toggle('brighten', brighten.checked);
  brighten.onchange = applyBright; applyBright();
  el.querySelector('#del').onclick = async () => {
    if (!confirm('Delete this night and all its pictures and clips? This can’t be undone.')) return;
    await db.deleteNight(nightId);
    location.hash = '#/';
  };
}

const tile = (label, value) => `<div class="tile"><div class="tile-v">${esc(value)}</div><div class="tile-l">${label}</div></div>`;

function chartHTML(night, buckets, events) {
  const max = Math.max(1, ...buckets);
  const size = 10 * 60e3;
  const gapAt = new Set();
  for (const g of events.filter((e) => e.kind === 'gap')) {
    for (let t = g.t; t <= g.until; t += size) gapAt.add(Math.floor((t - night.start) / size));
  }
  const soundAt = new Set(events.filter((e) => e.kind === 'sound').map((e) => Math.floor((e.t - night.start) / size)));
  return buckets.map((v, i) => {
    const h = v ? Math.max(6, (v / max) * 100) : 0;
    const at = fmtTime(night.start + i * size);
    return `<div class="bar${gapAt.has(i) ? ' gap' : ''}" title="${at}: ${v} sightings">
      <span style="height:${gapAt.has(i) && !v ? 100 : h}%"></span>${soundAt.has(i) ? '<i class="dot" title="noise"></i>' : ''}</div>`;
  }).join('');
}

function axisHTML(night, n) {
  const end = night.start + n * 10 * 60e3;
  const ticks = [];
  const first = new Date(night.start); first.setMinutes(0, 0, 0); first.setHours(first.getHours() + 1);
  const step = n > 48 ? 2 : 1;
  for (let t = first.getTime(); t < end; t += step * 3600e3) {
    ticks.push(`<span style="left:${((t - night.start) / (end - night.start)) * 100}%">${fmtHour(new Date(t).getHours())}</span>`);
  }
  return ticks.join('');
}

function drawHeat(cv, grid) {
  const img = cv.previousElementSibling;
  const paint = () => {
    const rows = grid.length, cols = grid[0].length;
    cv.width = cols * 20; cv.height = rows * 20;
    const g = cv.getContext('2d');
    const max = Math.max(1, ...grid.flat());
    g.filter = 'blur(14px)';
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      if (!grid[r][c]) continue;
      const a = 0.25 + 0.6 * (grid[r][c] / max);
      g.fillStyle = `rgba(255,170,60,${a})`;
      g.beginPath(); g.arc(c * 20 + 10, r * 20 + 10, 18, 0, Math.PI * 2); g.fill();
    }
  };
  img.complete ? paint() : (img.onload = paint);
}

function evHTML(e) {
  const t = fmtTime(e.t);
  if (e.kind === 'sound') return `<li class="ev sound"><time>${t}</time><span class="tag">🔊 Noise</span></li>`;
  if (e.kind === 'gap') return `<li class="ev gap"><time>${t}</time><span class="tag">⏸ App in background until ${fmtTime(e.until)}</span></li>`;
  const label = e.cat === true ? '🐈 Cat seen' : e.cat === false ? 'Movement (no cat spotted)' : 'Movement';
  return `<li class="ev${e.clipId ? ' has-clip' : ''}" ${e.clipId ? `data-clip="${e.clipId}"` : ''}>
    <time>${t}</time><span class="tag">${label}</span>
    ${e.snapId ? `<img data-snap="${e.snapId}" alt="Snapshot at ${t}" class="snap bright" loading="lazy">` : ''}
    ${e.clipId ? '<span class="play">▶ Clip</span>' : ''}</li>`;
}

async function playClips(ids) {
  const dlg = document.getElementById('player');
  const video = dlg.querySelector('video');
  const flip = dlg.querySelector('.flip');
  const label = dlg.querySelector('.player-label');
  let i = 0, flipTimer = null, closed = false;
  const stopFlip = () => { clearTimeout(flipTimer); flipTimer = null; };
  const next = async () => {
    stopFlip();
    while (i < ids.length && !closed) {
      const m = await db.getMedia(ids[i++]);
      label.textContent = ids.length > 1 ? `Clip ${i} of ${ids.length}` : '';
      if (m?.frames?.length) {            // photo burst: play as a flipbook
        video.hidden = true; flip.hidden = false;
        const srcs = m.frames.map(objURL);
        let f = 0;
        const step = () => {
          if (closed) return;
          if (f >= srcs.length) { next(); return; }
          flip.src = srcs[f++];
          flipTimer = setTimeout(step, m.interval || 500);
        };
        step();
        return;
      }
      if (m?.blob) {                      // video clip from older versions
        flip.hidden = true; video.hidden = false;
        video.src = objURL(m.blob);
        try { await video.play(); } catch {}
        return;
      }
    }
    if (!closed) dlg.close();
  };
  video.onended = next;
  dlg.onclose = () => { closed = true; stopFlip(); video.pause(); };
  dlg.querySelector('.close').onclick = () => dlg.close();
  dlg.showModal();
  await next();
}
