// The overnight watcher: camera + motion + cat recogniser + clips + sound.
import { diffFrames, meanLuma } from './motion.js';
import * as db from './store.js';

const AW = 160, AH = 120;            // analysis resolution
const TICK_MS = 500;
const MIN_RATIO = 0.002;             // share of pixels that must change to count as movement (a cat across the room is small)
const EVENT_EVERY_MS = 10e3;         // at most one logged sighting per 10 s while she keeps moving
const CLIP_MS = 8e3;                 // a "clip" is a burst of photos, not a video: recording video crashed Chrome on older phones
const BURST_EVERY_MS = 500;
const BURST_WIDTH = 960;
const SNAP_MAX_WIDTH = 1920;         // snapshots keep the camera's full clarity
const DETECT_W = 320, DETECT_H = 240; // the recogniser looks at a small copy, which is lighter on the graphics chip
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

/**
 * Opens the back camera at the highest resolution it offers (up to 1080p), at a low frame rate:
 * fewer frames per second lets the sensor expose longer, so night pictures are brighter and less grainy.
 * Then asks for continuous autofocus / exposure / white balance where the camera supports it.
 */
export async function openCamera(video) {
  let stream;
  const video_c = { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 10, max: 15 } };
  try { stream = await navigator.mediaDevices.getUserMedia({ video: video_c, audio: true }); }
  catch { stream = await navigator.mediaDevices.getUserMedia({ video: video_c, audio: false }); }
  const track = stream.getVideoTracks()[0];
  const caps = track.getCapabilities?.() || {};
  const advanced = {};
  if (caps.focusMode?.includes('continuous')) advanced.focusMode = 'continuous';
  if (caps.exposureMode?.includes('continuous')) advanced.exposureMode = 'continuous';
  if (caps.whiteBalanceMode?.includes('continuous')) advanced.whiteBalanceMode = 'continuous';
  if (Object.keys(advanced).length) { try { await track.applyConstraints({ advanced: [advanced] }); } catch {} }
  video.srcObject = stream;
  video.muted = true; video.playsInline = true;
  await video.play();
  return stream;
}

export function cameraInfo(stream) {
  const s = stream?.getVideoTracks()[0]?.getSettings?.() || {};
  return { width: s.width, height: s.height, frameRate: s.frameRate, focusMode: s.focusMode };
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
    this.detCanvas = document.createElement('canvas'); this.detCanvas.width = DETECT_W; this.detCanvas.height = DETECT_H;
    this.detCtx = this.detCanvas.getContext('2d');
  }

  async start() {
    this.night = { start: Date.now(), end: null, camera: cameraInfo(this.stream) };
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
    this.stopped = true;
    if (this.burstDone) await this.burstDone;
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
    // Grainy night-time sensor noise: a few changed pixels scattered over most of the frame, not one moving shape.
    if (m.ratio < 0.01 && m.bbox.w * m.bbox.h > AW * AH * 0.5) return;
    if (now - this.lastEvent < EVENT_EVERY_MS) return;

    let cat = null;
    if (this.detector && now - this.lastDetect > 1500) {
      this.lastDetect = now;
      try {
        this.detCtx.drawImage(this.video, 0, 0, DETECT_W, DETECT_H);
        const preds = await this.detector.detect(this.detCanvas, 5, 0.35);
        cat = preds.some((p) => p.class === 'cat' || p.class === 'dog');
      } catch { cat = null; }
    }
    this.lastEvent = now;
    this.counts.sightings++;
    if (cat) this.counts.cat++;

    const ev = { nightId: this.night.id, t: now, kind: 'motion', cat, ratio: +m.ratio.toFixed(4), cx: m.cx / AW, cy: m.cy / AH };
    if (this.counts.snaps < MAX_SNAPS) {
      const snap = await grab(this.video, Math.min(SNAP_MAX_WIDTH, this.video.videoWidth || 640), 0.85);
      if (snap) { ev.snapId = await db.addMedia(this.night.id, 'snap', snap); this.counts.snaps++; }
    }
    const worthClip = cat === true || !this.detector;
    if (worthClip && !this.recording && this.counts.clips < MAX_CLIPS && now - this.lastClipEnd > CLIP_COOLDOWN_MS) {
      ev.clipId = await this.captureBurst();
    }
    await db.addEvent(ev);
    this.onUpdate(this.status());
  }

  /**
   * Reserves a media id now and fills it in once the burst is done: a photo every 0.5 s for 8 s,
   * played back later as a flipbook.
   */
  async captureBurst() {
    this.recording = true;
    this.counts.clips++;
    const id = await db.addMedia(this.night.id, 'burst', null);
    this.burstDone = (async () => {
      const frames = [];
      const end = Date.now() + CLIP_MS;
      while (Date.now() < end && !this.stopped) {
        if (document.visibilityState === 'visible') {
          const f = await grab(this.video, Math.min(BURST_WIDTH, this.video.videoWidth || 640), 0.75);
          if (f) frames.push(f);
        }
        await new Promise((r) => setTimeout(r, BURST_EVERY_MS));
      }
      await db.putMedia({ id, nightId: this.night.id, type: 'burst', frames, interval: BURST_EVERY_MS });
      this.recording = false; this.lastClipEnd = Date.now(); this.burstDone = null;
    })();
    return id;
  }
}
