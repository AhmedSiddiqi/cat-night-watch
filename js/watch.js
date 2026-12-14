// The overnight watcher: camera + motion + cat recogniser + clips + sound.
import { diffFrames, meanLuma } from './motion.js';
import * as db from './store.js';

const AW = 160, AH = 120;            // analysis resolution
const TICK_MS = 500;
const MIN_RATIO = 0.004;             // share of pixels that must change to count as movement
const EVENT_EVERY_MS = 10e3;         // at most one logged sighting per 10 s while she keeps moving
const CLIP_MS = 8e3;
const CLIP_COOLDOWN_MS = 20e3;
const MAX_SNAPS = 300, MAX_CLIPS = 60;
const SOUND_EVERY_MS = 15e3;
export const DARK_LUMA = 22;

let detectorPromise;
/** Loads the on-device cat recogniser once; resolves to null if it can't load (e.g. offline). */
export function loadDetector() {
  detectorPromise ??= (async () => {
    try {
      await loadScript('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js');
      await loadScript('https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js');
      return await window.cocoSsd.load({ base: 'lite_mobilenet_v2' });
    } catch (e) {
      console.warn('Cat recogniser unavailable, using movement only', e);
      return null;
    }
  })();
  return detectorPromise;
}

function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error('failed ' + src));
    document.head.appendChild(s);
  });
}

function pickMime() {
  const opts = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return opts.find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || '';
}

export async function openCamera(video) {
  let stream;
  const video_c = { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15 } };
  try { stream = await navigator.mediaDevices.getUserMedia({ video: video_c, audio: true }); }
  catch { stream = await navigator.mediaDevices.getUserMedia({ video: video_c, audio: false }); }
  video.srcObject = stream;
  video.muted = true; video.playsInline = true;
  await video.play();
  return stream;
}

/** Brightness of the current camera view, 0–255. */
export function brightness(video) {
  const c = document.createElement('canvas'); c.width = AW; c.height = AH;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(video, 0, 0, AW, AH);
  return meanLuma(g.getImageData(0, 0, AW, AH).data);
}

function grab(video, width, quality = 0.7) {
  const c = document.createElement('canvas');
  c.width = width; c.height = Math.round(width * (video.videoHeight / video.videoWidth || 0.75));
  c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', quality));
}
const blobToDataURL = (b) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); });

export class NightWatch {
  constructor({ video, stream, onUpdate }) {
    this.video = video; this.stream = stream; this.onUpdate = onUpdate || (() => {});
    this.canvas = document.createElement('canvas'); this.canvas.width = AW; this.canvas.height = AH;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.prev = null;
    this.counts = { sightings: 0, cat: 0, clips: 0, snaps: 0, sounds: 0 };
    this.lastEvent = 0; this.lastClipEnd = 0; this.lastSound = 0; this.lastDetect = 0; this.lastCat = false;
    this.recording = false; this.hiddenAt = null;
    this.mime = pickMime();
  }

  async start() {
    this.night = { start: Date.now(), end: null, mime: this.mime };
    this.night.id = await db.addNight(this.night);
    await this.saveStill();
    this.detector = await Promise.race([loadDetector(), new Promise((r) => setTimeout(() => r(null), 20e3))]);
    this.night.recogniser = !!this.detector;
    await db.putNight(this.night);
    await this.keepAwake();
    this.onVis = () => this.visibilityChanged();
    document.addEventListener('visibilitychange', this.onVis);
    this.setupSound();
    this.timer = setInterval(() => this.tick().catch((e) => console.error(e)), TICK_MS);
    this.stillTimer = setInterval(() => this.saveStill(), 30 * 60e3);
    this.onUpdate(this.status());
    return this.night.id;
  }

  async stop() {
    clearInterval(this.timer); clearInterval(this.stillTimer);
    document.removeEventListener('visibilitychange', this.onVis);
    if (this.rec?.state === 'recording') { this.rec.stop(); await new Promise((r) => setTimeout(r, 300)); }
    this.audioCtx?.close();
    try { await this.wakeLock?.release(); } catch {}
    this.stream.getTracks().forEach((t) => t.stop());
    this.night.end = Date.now();
    await db.putNight(this.night);
    return this.night.id;
  }

  status() {
    return { ...this.counts, start: this.night?.start, recogniser: !!this.detector, wakeLock: !!this.wakeLock && !this.wakeLock.released };
  }

  async keepAwake() {
    try { this.wakeLock = await navigator.wakeLock?.request('screen'); } catch { this.wakeLock = null; }
  }

  async visibilityChanged() {
    if (document.visibilityState === 'hidden') { this.hiddenAt = Date.now(); return; }
    await this.keepAwake();
    if (this.hiddenAt && Date.now() - this.hiddenAt > 5e3) {
      await db.addEvent({ nightId: this.night.id, t: this.hiddenAt, kind: 'gap', until: Date.now() });
    }
    this.hiddenAt = null; this.prev = null;
    this.onUpdate(this.status());
  }

  async saveStill() {
    const b = await grab(this.video, 480, 0.6);
    if (!b) return;
    this.night.still = await blobToDataURL(b);
    if (this.night.id) await db.putNight(this.night);
  }

  setupSound() {
    const track = this.stream.getAudioTracks()[0];
    if (!track) return;
    try {
      this.audioCtx = new AudioContext();
      const src = this.audioCtx.createMediaStreamSource(new MediaStream([track]));
      this.analyser = this.audioCtx.createAnalyser(); this.analyser.fftSize = 1024;
      src.connect(this.analyser);
      this.audioBuf = new Float32Array(this.analyser.fftSize);
      this.noiseFloor = 0.01;
    } catch { this.analyser = null; }
  }

  soundLevel() {
    if (!this.analyser) return 0;
    this.analyser.getFloatTimeDomainData(this.audioBuf);
    let s = 0; for (const v of this.audioBuf) s += v * v;
    return Math.sqrt(s / this.audioBuf.length);
  }

  async tick() {
    if (document.visibilityState === 'hidden' || this.video.readyState < 2) return;
    const now = Date.now();

    // Sound spikes (meows, thuds)
    const lvl = this.soundLevel();
    if (lvl) {
      if (lvl > Math.max(0.06, this.noiseFloor * 5) && now - this.lastSound > SOUND_EVERY_MS) {
        this.lastSound = now; this.counts.sounds++;
        await db.addEvent({ nightId: this.night.id, t: now, kind: 'sound', level: +lvl.toFixed(3) });
        this.onUpdate(this.status());
      }
      this.noiseFloor = this.noiseFloor * 0.98 + Math.min(lvl, 0.05) * 0.02;
    }

    // Movement
    this.ctx.drawImage(this.video, 0, 0, AW, AH);
    const cur = this.ctx.getImageData(0, 0, AW, AH).data;
    const prev = this.prev; this.prev = cur;
    if (!prev) return;
    const m = diffFrames(prev, cur, AW, AH);
    if (m.lightChange || m.ratio < MIN_RATIO) return;
    if (now - this.lastEvent < EVENT_EVERY_MS) return;

    let cat = null;
    if (this.detector && now - this.lastDetect > 1500) {
      this.lastDetect = now;
      try {
        const preds = await this.detector.detect(this.video, 5, 0.35);
        cat = preds.some((p) => p.class === 'cat' || p.class === 'dog');
      } catch { cat = null; }
    }
    this.lastEvent = now;
    this.counts.sightings++;
    if (cat) this.counts.cat++;

    const ev = { nightId: this.night.id, t: now, kind: 'motion', cat, ratio: +m.ratio.toFixed(4), cx: m.cx / AW, cy: m.cy / AH };
    if (this.counts.snaps < MAX_SNAPS) {
      const snap = await grab(this.video, 480);
      if (snap) { ev.snapId = await db.addMedia(this.night.id, 'snap', snap); this.counts.snaps++; }
    }
    const worthClip = cat === true || !this.detector;
    if (worthClip && !this.recording && this.counts.clips < MAX_CLIPS && now - this.lastClipEnd > CLIP_COOLDOWN_MS && window.MediaRecorder) {
      ev.clipId = await this.recordClip();
    }
    await db.addEvent(ev);
    this.onUpdate(this.status());
  }

  /** Reserves a media id now, fills it in when the 8 s clip finishes. */
  async recordClip() {
    this.recording = true;
    const id = await db.addMedia(this.night.id, 'clip', null);
    const chunks = [];
    try {
      this.rec = new MediaRecorder(this.stream, { ...(this.mime && { mimeType: this.mime }), videoBitsPerSecond: 600e3 });
    } catch { this.recording = false; return undefined; }
    this.rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    this.rec.onstop = async () => {
      const blob = new Blob(chunks, { type: this.rec.mimeType || this.mime || 'video/webm' });
      await db.putMedia({ id, nightId: this.night.id, type: 'clip', blob });
      this.recording = false; this.lastClipEnd = Date.now();
    };
    this.rec.start();
    this.counts.clips++;
    setTimeout(() => this.rec?.state === 'recording' && this.rec.stop(), CLIP_MS);
    return id;
  }
}
