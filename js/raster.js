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
export function alphaBounds(data, w, h, threshold = 4, channels = 4) {
  let left = w, right = -1, top = h, bottom = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (data[(row + x + 1) * channels - 1] > threshold) {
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

/** One line of the distance transform: squared distances, and which pixel each one leads to. */
function nearestAlong(grid, from, offset, stride, length, f, g, v, z) {
  let k = -1;
  for (let q = 0; q < length; q++) {
    f[q] = grid[offset + q * stride];
    g[q] = from[offset + q * stride];
    if (f[q] >= INF) continue;
    let s = -INF;
    while (k >= 0) {
      const r = v[k];
      s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2;
      if (s > z[k]) break;
      k--;
    }
    if (k < 0) s = -INF;
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  if (k < 0) return;
  for (let q = 0, i = 0; q < length; q++) {
    while (z[i + 1] < q) i++;
    const r = v[i];
    grid[offset + q * stride] = f[r] + (q - r) * (q - r);
    from[offset + q * stride] = g[r];
  }
}

/** The alpha channel of RGBA pixels, 0..1. */
export function alphaOf(data) {
  const alpha = new Float32Array(data.length / 4);
  for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3] / 255;
  return alpha;
}

/**
 * Distance from the middle of every pixel to the edge of a shape (exact, after Felzenszwalb & Huttenlocher).
 * A half-covered pixel says where inside it the edge runs, so results are finer than a pixel.
 * Negative just inside the shape. With inside = true, measures towards the empty side instead.
 */
export function distanceField(alpha, w, h, { inside = false, faintest = 1 / 255 } = {}) {
  const grid = new Float64Array(w * h).fill(INF);
  const from = new Int32Array(w * h);
  for (let i = 0; i < grid.length; i++) {
    if ((inside ? 1 - alpha[i] : alpha[i]) < faintest) continue;
    grid[i] = 0;
    from[i] = i;
  }
  const size = Math.max(w, h);
  const f = new Float64Array(size);
  const g = new Int32Array(size);
  const z = new Float64Array(size + 1);
  const v = new Uint32Array(size);
  for (let x = 0; x < w; x++) nearestAlong(grid, from, x, w, h, f, g, v, z);
  for (let y = 0; y < h; y++) nearestAlong(grid, from, y * w, 1, w, f, g, v, z);
  for (let i = 0; i < grid.length; i++) {
    const a = alpha[from[i]];
    grid[i] = grid[i] >= INF ? 1e9 : Math.sqrt(grid[i]) + 0.5 - (inside ? 1 - a : a);
  }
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

function boxPass(from, to, w, h, half) {
  // Averages a window 2 * half wide along each row, and writes the result turned on its side.
  const sum = new Float64Array(w + 1);
  const width = 2 * half;
  for (let y = 0; y < h; y++) {
    for (let x = 0, at = y * w; x < w; x++) sum[x + 1] = sum[x] + from[at + x];
    const upTo = p => {
      if (p <= 0) return 0;
      if (p >= w) return sum[w];
      const i = p | 0;
      return sum[i] + (p - i) * (sum[i + 1] - sum[i]);
    };
    for (let x = 0; x < w; x++) to[x * h + y] = (upTo(x + 0.5 + half) - upTo(x + 0.5 - half)) / width;
  }
}

/** Blur a plane with repeated box averages. Everything beyond its edges counts as 0. */
export function boxBlur(plane, w, h, half, passes) {
  if (half <= 0.5) return plane;
  let a = plane;
  let b = new Float32Array(plane.length);
  let spare = new Float32Array(plane.length);
  for (let i = 0; i < passes; i++) {
    boxPass(a, b, w, h, half);
    boxPass(b, spare, h, w, half);
    [a, spare] = [spare, a === plane ? new Float32Array(plane.length) : a];
  }
  return a;
}
