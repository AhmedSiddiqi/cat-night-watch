# Cat Night Watch Implementation Plan

**Goal:** A phone web app that watches the cat overnight and shows a morning recap.
**Architecture:** A static page with ES modules and no build step. The pure logic (motion and stats) is unit-tested with `node --test`, and the browser glue is checked in a browser.
**Tech stack:** HTML/CSS/JS, IndexedDB, MediaRecorder, Web Audio, Wake Lock, TensorFlow.js COCO-SSD (CDN).
**Spec:** design.md

## Global constraints
- No footage leaves the phone. The only network fetches are the page and the recogniser model.
- Per-night caps: 300 snapshots and 60 clips. Clips are about 8 seconds, with a cooldown of at least 20 seconds between clips.
- A brightness check at Start warns when the scene is too dark.

## Review focus
1. The screen locks or the tab is hidden. Re-acquire the wake lock when the tab is visible again, and log a "gap" so the recap shows it.
2. Total darkness or a lighting change, like a lamp switching off. The whole frame changes, so treat it as a light change rather than a cat event (more than 60% of pixels changed).
3. The recogniser fails to load (offline). Fall back to motion only and label events "movement".
4. Storage is full or the caps are reached. Stop saving clips, but keep logging events.
5. A night with zero events. The recap says "Quiet night" instead of breaking.

## Files
- `index.html`, `styles.css`
- `js/motion.js`: `diffFrames(prev, cur, w, h, opts) -> {ratio, bbox|null, cx, cy, lightChange}`, plus `meanLuma(data) -> 0..255`
- `js/stats.js`: `summarizeNight(night, events) -> {watchedMin, activeMin, spells, longestSpellMin, busiestHour, firstSeen, lastSeen, catEvents}`, `activityBuckets(night, events, minutes=10) -> number[]`, `heatGrid(events, cols=16, rows=12) -> number[][]`
- `js/store.js`: IndexedDB stores `nights`, `events`, `media`
- `js/watch.js`: the night-mode loop
- `js/report.js`: renders the recap and the past nights
- `js/app.js`: view switching
- `test/*.test.mjs`

## Tasks
1. motion.js, test-first: identical frames give ratio 0; a 20×20 changed block gives a bbox around that block; a full-frame change gives lightChange true.
2. stats.js, test-first: events 1 minute apart form one spell, and events 15 minutes apart form two; busiest hour; empty events give activeMin 0; the bucket count equals the night length divided by 10 minutes.
3. store.js, watch.js, report.js, app.js and the UI: browser-verified with a fake camera stream.
4. Deploy to Vercel, then open the live URL and verify that it loads and the recogniser model downloads.
