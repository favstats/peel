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
 * Whoever only cares about what's `within` some distance gets it sooner. Further away it just says "far".
 */
export function distanceField(alpha, w, h, { inside = false, faintest = 1 / 255, within = Infinity } = {}) {
  const grid = new Float64Array(w * h).fill(INF);
  const from = new Int32Array(w * h);
  // Up and down every column: the nearest pixel of the shape is the last one that came by.
  for (let i = 0; i < grid.length; i++) {
    if ((inside ? 1 - alpha[i] : alpha[i]) >= faintest) { grid[i] = 0; from[i] = i; }
    else if (i >= w && grid[i - w] < INF) { grid[i] = grid[i - w] + 1; from[i] = from[i - w]; }
  }
  for (let i = grid.length - w - 1; i >= 0; i--) if (grid[i + w] + 1 < grid[i]) { grid[i] = grid[i + w] + 1; from[i] = from[i + w]; }

  // Along every row, each of those is the bottom of a parabola, and the lowest one counts.
  const [f, g, z, v] = [new Float64Array(w), new Int32Array(w), new Float64Array(w + 1), new Uint32Array(w)];
  const most = Math.min(INF, within * within);
  for (let row = 0; row < grid.length; row += w) {
    let k = -1;
    for (let q = 0; q < w; q++) {
      const d = grid[row + q];
      f[q] = d >= INF ? INF : d * d;
      g[q] = from[row + q];
      if (f[q] >= INF || f[q] > most || (!d && q && q < w - 1 && !f[q - 1] && !grid[row + q + 1])) continue; // the middle of a run is never nearest to anything outside it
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
    for (let q = 0, i = 0; q < w; q++) {
      const at = row + q;
      if (k >= 0) while (z[i + 1] < q) i++;
      if (!f[q]) grid[at] = 0.5 - (inside ? 1 - alpha[at] : alpha[at]);
      else if (k < 0) grid[at] = 1e9;
      else {
        const r = v[i];
        const a = alpha[g[r]];
        grid[at] = Math.sqrt(f[r] + (q - r) * (q - r)) + 0.5 - (inside ? 1 - a : a);
      }
    }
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
