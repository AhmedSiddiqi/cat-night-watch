import * as db from './store.js';
import { NightWatch, openCamera, cameraInfo, brightness, loadDetector, DARK_LUMA } from './watch.js';
import { renderReport, nightLine, releaseURLs } from './report.js';

const $ = (s) => document.querySelector(s);
const views = ['home', 'setup', 'watching', 'report'];
const show = (name) => views.forEach((v) => ($('#' + v).hidden = v !== name));

let watch = null, stream = null, lightTimer = null;

async function route() {
  const h = location.hash;
  if (watch && !h.startsWith('#/watch')) { location.hash = '#/watch'; return; }
  clearInterval(lightTimer);
  if (h === '#/setup') return setup();
  if (h === '#/watch') return watch ? show('watching') : (location.hash = '#/');
  const m = h.match(/^#\/night\/(\d+)/);
  if (m) { show('report'); window.scrollTo(0, 0); return renderReport($('#report'), +m[1]); }
  stopStream();
  return home();
}

function stopStream() { stream?.getTracks().forEach((t) => t.stop()); stream = null; }

async function home() {
  show('home');
  releaseURLs();
  document.body.classList.remove('brighten');
  await db.closeOrphanNights(watch?.night?.id);
  const nights = await db.listNights();
  const list = $('#nights');
  if (!nights.length) { list.innerHTML = '<li class="muted">No nights yet. Your first recap will appear here tomorrow morning.</li>'; return; }
  const lines = await Promise.all(nights.map(nightLine));
  list.innerHTML = nights.map((n, i) => `<li><a href="#/night/${n.id}"><strong>${lines[i].title}</strong><span>${lines[i].sub}</span></a></li>`).join('');
  const est = await db.storageEstimate();
  $('#storage').textContent = est ? `Using ${(est.usage / 1e6).toFixed(0)} MB of this phone’s storage.` : '';
}

async function setup() {
  show('setup');
  const video = $('#cam'), meter = $('#light'), warn = $('#darkwarn'), btn = $('#go'), status = $('#setupstatus');
  btn.disabled = true;
  try {
    if (!stream) {
      // Get the recogniser ready first, so its heavy start-up doesn't overlap the camera starting.
      status.textContent = 'Getting the cat recogniser ready…';
      await Promise.race([loadDetector(), new Promise((r) => setTimeout(r, 20e3))]);
      if (location.hash !== '#/setup') return;
      status.textContent = 'Starting the camera…';
      stream = await openCamera(video);
    }
    const ci = cameraInfo(stream);
    status.textContent = ci.width ? `Camera: ${ci.width}×${ci.height}${ci.frameRate ? ` at ${Math.round(ci.frameRate)} fps` : ''}` : '';
  } catch (e) {
    status.textContent = '';
    $('#camerr').hidden = false;
    $('#camerr').textContent = 'Couldn’t open the camera. Allow camera access for this site in your browser settings, then try again.';
    return;
  }
  $('#camerr').hidden = true;
  btn.disabled = false;
  const check = () => {
    const b = brightness(video);
    meter.value = b;
    warn.hidden = b >= DARK_LUMA;
  };
  check(); lightTimer = setInterval(check, 1000);
}

async function startNight() {
  if (!stream || watch) return; // camera not ready yet, or already watching
  clearInterval(lightTimer);
  $('#go').disabled = true;
  $('#go').textContent = 'Starting…';
  document.documentElement.requestFullscreen?.().catch(() => {}); // nice-to-have; never wait on it
  // Keep a live (but invisible) video on the watching screen so the browser keeps decoding frames.
  const cam = $('#cam');
  $('#watching').prepend(cam);
  watch = new NightWatch({ video: cam, stream, onUpdate: paintStatus });
  location.hash = '#/watch';
  await watch.start();
  $('#go').textContent = 'Start watching';
  $('#go').disabled = false;
  tickClock();
}

function paintStatus(st) {
  $('#w-count').textContent = st.sightings ? `${st.sightings} sighting${st.sightings === 1 ? '' : 's'}${st.cat ? ` · ${st.cat} cat` : ''}` : 'Watching…';
  $('#w-awake').hidden = st.wakeLock;
}

function tickClock() {
  if (!watch) return;
  $('#w-clock').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  // Drift the dim text a little so nothing sits still on the screen all night.
  const w = $('#w-dim');
  w.style.transform = `translate(${(Math.random() - 0.5) * 40}px, ${(Math.random() - 0.5) * 80}px)`;
  setTimeout(tickClock, 30e3);
}

async function stopNight() {
  if (!confirm('Stop watching and see the recap?')) return;
  const id = await watch.stop();
  watch = null; stream = null;
  $('#setup .preview').prepend($('#cam'));
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  location.hash = `#/night/${id}`;
}

let hideTimer;
function revealControls() {
  $('#w-controls').hidden = false;
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { $('#w-controls').hidden = true; $('#cam').classList.remove('peek'); }, 8000);
}

$('#go').onclick = startNight;
$('#watching').addEventListener('click', (e) => { if (!e.target.closest('button')) revealControls(); });
$('#w-stop').onclick = stopNight;
$('#w-peek').onclick = () => { $('#cam').classList.toggle('peek'); revealControls(); };
window.addEventListener('beforeunload', (e) => { if (watch) { e.preventDefault(); e.returnValue = ''; } });
window.addEventListener('hashchange', route);
route();
