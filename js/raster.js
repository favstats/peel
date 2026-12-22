// Small pixel helpers shared by the compositor and the sticker finisher.
// Everything here runs inside a worker on OffscreenCanvas.

export function makeCanvas(w, h, readback = false) {
  const canvas = new OffscreenCanvas(Math.max(1, Math.ceil(w)), Math.max(1, Math.ceil(h)));
  const ctx = canvas.getContext('2d', { willReadFrequently: readback });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

/** Repeatedly halve a canvas. Each step averages 2x2 pixels exactly, so thin lines survive. */
export function halve(canvas, times) {
  let src = canvas;
  for (let i = 0; i < times; i++) {
    const w = Math.max(1, Math.ceil(src.width / 2));
    const h = Math.max(1, Math.ceil(src.height / 2));
    const ctx = makeCanvas(w, h);
    ctx.drawImage(src, 0, 0, src.width / 2, src.height / 2);
    src = ctx.canvas;
  }
  return src;
}

/** Bounding box of pixels above an alpha threshold, or null when there are none. */
export function alphaBounds(data, w, h, threshold = 4) {
  let left = w, right = -1, top = h, bottom = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (data[(row + x) * 4 + 3] > threshold) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        bottom = y;
      }
    }
  }
  return right < 0 ? null : { left, top, right: right + 1, bottom: bottom + 1 };
}

const INF = 1e20;

function edt1d(grid, offset, stride, length, f, v, z) {
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  f[0] = grid[offset];
  for (let q = 1, k = 0, s = 0; q < length; q++) {
    f[q] = grid[offset + q * stride];
    const q2 = q * q;
    do {
      const r = v[k];
      s = (f[q] - f[r] + q2 - r * r) / (q - r) / 2;
    } while (s <= z[k] && --k > -1);
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  for (let q = 0, k = 0; q < length; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    grid[offset + q * stride] = f[r] + (q - r) * (q - r);
  }
}

/**
 * Distance from every pixel to the nearest solid pixel (Felzenszwalb & Huttenlocher),
 * using partial alpha at edges for sub-pixel accuracy.
 * With inside = true, measures to the nearest empty pixel instead.
 */
export function distanceField(data, w, h, inside = false) {
  const grid = new Float64Array(w * h);
  for (let i = 0; i < grid.length; i++) {
    let a = data[i * 4 + 3] / 255;
    if (inside) a = 1 - a;
    if (a >= 0.99) grid[i] = 0;
    else if (a < 0.1) grid[i] = INF;
    else grid[i] = Math.max(0, 0.5 - a) ** 2;
  }
  const size = Math.max(w, h);
  const f = new Float64Array(size);
  const z = new Float64Array(size + 1);
  const v = new Uint32Array(size);
  for (let x = 0; x < w; x++) edt1d(grid, x, w, h, f, v, z);
  for (let y = 0; y < h; y++) edt1d(grid, y * w, 1, w, f, v, z);
  for (let i = 0; i < grid.length; i++) grid[i] = Math.sqrt(grid[i]);
  return grid;
}

/** A solid-colour canvas whose alpha comes from coverage(i) in 0..1. */
export function coverageCanvas(w, h, [r, g, b], coverage) {
  const ctx = makeCanvas(w, h);
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let i = 0; i < w * h; i++) {
    const a = coverage(i);
    if (a <= 0) continue;
    const p = i * 4;
    d[p] = r; d[p + 1] = g; d[p + 2] = b;
    d[p + 3] = a >= 1 ? 255 : a * 255;
  }
  ctx.putImageData(img, 0, 0);
  return ctx.canvas;
}
