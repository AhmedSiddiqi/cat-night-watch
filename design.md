# Cat Night Watch: design

## Why
Ahmed is curious what his cat does at night while he sleeps. Success means a quick, fun morning recap: when she was up, how busy she was, and what she was actually doing.

## Goals
- The phone stays in one room overnight, propped up and plugged in, and acts as the camera.
- It records only when something moves (and, ideally, when it's actually the cat), so there are no hours of empty footage.
- Morning recap: a night summary, an activity chart, a timeline of snapshots, and a highlights reel of short clips.
- Past nights are kept, so nights can be compared.

## Non-goals
- Live viewing from another device, or alerts during the night.
- Covering more than one room.
- Uploading anything to the cloud. Footage stays on the phone.
- Health or vet-grade analysis.

## Anti-goals (would count as a failure even if it "works")
- It quietly stops partway through the night: the screen locks, or the tab gets put to sleep.
- It fills the phone's storage.
- The screen lights up the bedroom.

## Constraints
- A phone camera has no night vision, so the room needs some dim light (a night light or a hallway light). The app checks brightness at Start and warns if it's too dark.
- The browser needs HTTPS to use the camera, so the app is hosted on a public URL. Only the app's code is public; no footage leaves the phone.
- The app has to stay open in front with the screen on. It uses the browser's "keep screen awake" feature and shows a black screen to save battery and avoid light.

## Approaches considered
1. **Web app on the phone (chosen).** No install, private, works on iPhone and Android. The trade-off is that it must stay open in front all night.
2. Native phone app: more reliable in the background, but much more work, and an iPhone needs developer signing. Overkill for curiosity.
3. The phone streams to the PC, which records: the PC must stay on all night, and there are more parts that can fail.

## Design (my calls, open to correction)
- **Stack:** one static page (HTML, CSS and JavaScript), no build step. It's hosted on Vercel, through the Vercel connection Ahmed already has.
- **Night mode:** Start → camera on (back camera, low resolution) → keep screen awake → black "sleeping" screen with a tiny clock and a counter of events caught. A tap reveals a Stop button.
- **Motion detection:** compares frames about twice a second. When enough pixels change, the app checks whether a cat is in view, using an on-device image recogniser (TensorFlow.js COCO-SSD). Events are labelled "cat seen" or "movement only", so a gust or a light change can be filtered out. If the recogniser can't load, motion alone still works.
- **What gets saved for each event:** the time, how much movement there was, where in the frame it happened, one snapshot, and a short clip of about 8 seconds with sound. There's a cooldown so one long zoomie doesn't make 50 clips.
- **Sound:** loud moments, like meows or a thud, are marked on the timeline even when nothing moves.
- **Storage:** everything is kept in the phone's browser storage, capped per night (about 300 snapshots and 60 clips), and old nights can be deleted.
- **Morning recap:**
  - Summary: hours watched, minutes active, number of active spells, longest spell, busiest hour, first and last sighting.
  - An activity chart across the night, in 10-minute bars.
  - A "favourite spots" heat map drawn over a still of the room.
  - A timeline of snapshot cards; tap one to play its clip.
  - A highlights reel that plays all the clips back to back.
  - A list of past nights, each with its headline numbers.

## Left to the builder
The exact movement threshold and recogniser confidence (both tuned during testing), and the visual styling (calm, dark, phone-first).
