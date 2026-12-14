// Pure frame-comparison helpers. Frames are RGBA Uint8ClampedArrays (canvas ImageData.data).

const luma = (d, i) => (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;

export function meanLuma(data) {
  let sum = 0, n = 0;
  for (let i = 0; i < data.length; i += 16) { sum += luma(data, i); n++; }
  return n ? sum / n : 0;
}

/**
 * Compare two frames.
 * @returns {{ratio:number, bbox:{x,y,w,h}|null, cx:number, cy:number, lightChange:boolean}}
 *   ratio: share of pixels that changed; cx/cy: centre of the changed area in pixels.
 */
export function diffFrames(prev, cur, w, h, opts = {}) {
  const pixelThreshold = opts.pixelThreshold ?? 25;
  const lightChangeRatio = opts.lightChangeRatio ?? 0.6;
  let changed = 0, minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (Math.abs(luma(prev, i) - luma(cur, i)) > pixelThreshold) {
        changed++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  const ratio = changed / (w * h);
  if (!changed) return { ratio: 0, bbox: null, cx: 0, cy: 0, lightChange: false };
  const bbox = { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  return {
    ratio,
    bbox,
    cx: bbox.x + bbox.w / 2,
    cy: bbox.y + bbox.h / 2,
    lightChange: ratio > lightChangeRatio,
  };
}
