// Bends a picture softly, as if it were rubber. Works out where every pixel comes from, so there are no seams.

/**
 * One soft spot: { cx, cy, r } plus what it's doing right now, any of
 * dx, dy (shoved over), grow (0.3 is 30% larger), shut (1 is squeezed flat, like an eyelid), twist (radians).
 * A spot moves most in its middle and not at all at its rim, so it always joins up with what's around it.
 */
export function shove(spots, x, y, out, lids = true) {
  let [ox, oy] = [0, 0];
  for (const s of spots) {
    const [px, py] = [x - s.cx, y - s.cy];
    const far = (px * px + py * py) / (s.r * s.r);
    if (far >= 1) continue;
    const w = (1 - far) * (1 - far);
    ox += w * (s.dx ?? 0) + w * px * (s.grow ?? 0);
    oy += w * (s.dy ?? 0) + w * py * (s.grow ?? 0);
    if (lids && s.shut) oy -= s.shut * lid(far) * py;
    if (s.twist) {
      const [cos, sin] = [Math.cos(s.twist * w), Math.sin(s.twist * w)];
      ox += cos * px - sin * py - px;
      oy += sin * px + cos * py - py;
    }
  }
  out[0] = ox;
  out[1] = oy;
}

/** An eyelid closes over most of its spot, not just the middle. */
function lid(far) {
  const u = Math.sqrt(far);
  if (u <= 0.5) return 1;
  const t = (u - 0.5) * 2;
  return u >= 1 ? 0 : 1 - t * t * (3 - 2 * t);
}

/** The other way round: which point of the picture ends up at (x, y)? */
export function whence(spots, x, y, out) {
  // Guess, see where that point goes, and correct the guess.
  let [px, py] = [x, y];
  for (let tries = 0; tries < 60; tries++) {
    shove(spots, px, py, out, false);
    const [ex, ey] = [x - out[0] - px, y - out[1] - py];
    px += ex;
    py += ey;
    if (ex * ex + ey * ey < 1e-4) break;
  }
  for (const s of spots) {
    const across = (px - s.cx) ** 2;
    const reach = s.r * s.r;
    const target = py - s.cy;
    if (!s.shut || across + target * target >= reach) continue;
    // Points only ever move towards the middle line and never overtake each other, so halving the gap finds it.
    let [low, high] = [Math.abs(target), Math.sqrt(reach - across)];
    for (let i = 0; i < 14; i++) {
      const mid = (low + high) / 2;
      if (mid * (1 - s.shut * lid((across + mid * mid) / reach)) < Math.abs(target)) low = mid; else high = mid;
    }
    py = s.cy + Math.sign(target) * low;
  }
  out[0] = px;
  out[1] = py;
}

/** The furthest a spot can be shoved for its size before the picture would fold over itself. */
export const FOLDS = 0.55;

/**
 * @param from   { data, width, height }: the picture, with `fz` pixels per unit, its corner at (fx, fy)
 * @param to     the same for the part of the result to fill in
 * @param source  (x, y, out) => the picture's point that ends up at (x, y)
 * @param step   distance between the points that are worked out exactly; the rest lie smoothly between them
 */
export function bend(from, [fx, fy, fz], to, [tx, ty, tz], source, step = 6) {
  const { data: src, width: sw, height: sh } = from;
  const { data: dst, width: w, height: h } = to;
  const cell = Math.max(2, Math.round(step * tz));
  const cols = Math.ceil(w / cell) + 1;
  const rows = Math.ceil(h / cell) + 1;
  const sourceX = new Float32Array(cols * rows);
  const sourceY = new Float32Array(cols * rows);
  const moved = [0, 0];
  for (let j = 0, n = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++, n++) {
      source(tx + (i * cell + 0.5) / tz, ty + (j * cell + 0.5) / tz, moved);
      sourceX[n] = (moved[0] - fx) * fz - 0.5;
      sourceY[n] = (moved[1] - fy) * fz - 0.5;
    }
  }
  for (let y = 0, o = 0; y < h; y++) {
    const row = Math.floor(y / cell);
    const v = (y - row * cell) / cell;
    for (let i = 0; i < cols - 1; i++) {
      const n = row * cols + i;
      const x0 = sourceX[n] + (sourceX[n + cols] - sourceX[n]) * v;
      const y0 = sourceY[n] + (sourceY[n + cols] - sourceY[n]) * v;
      const dx = (sourceX[n + 1] + (sourceX[n + cols + 1] - sourceX[n + 1]) * v - x0) / cell;
      const dy = (sourceY[n + 1] + (sourceY[n + cols + 1] - sourceY[n + 1]) * v - y0) / cell;
      const end = Math.min(cell, w - i * cell);
      for (let k = 0; k < end; k++, o += 4) {
        const X = x0 + dx * k;
        const Y = y0 + dy * k;
        const ix = Math.floor(X);
        const iy = Math.floor(Y);
        if (ix < 0 || iy < 0 || ix >= sw - 1 || iy >= sh - 1) { dst[o + 3] = 0; continue; }
        const a = (iy * sw + ix) * 4;
        const b = a + 4;
        const c = a + sw * 4;
        const d = c + 4;
        const [aa, ab, ac, ad] = [src[a + 3], src[b + 3], src[c + 3], src[d + 3]];
        if (!(aa | ab | ac | ad)) { dst[o + 3] = 0; continue; }
        const [u, t] = [X - ix, Y - iy];
        // Weighted by opacity, so that see-through pixels don't leave a dark rim.
        const wa = (1 - u) * (1 - t) * aa;
        const wb = u * (1 - t) * ab;
        const wc = (1 - u) * t * ac;
        const wd = u * t * ad;
        const alpha = wa + wb + wc + wd;
        const by = alpha > 0 ? 1 / alpha : 0;
        dst[o] = (src[a] * wa + src[b] * wb + src[c] * wc + src[d] * wd) * by;
        dst[o + 1] = (src[a + 1] * wa + src[b + 1] * wb + src[c + 1] * wc + src[d + 1] * wd) * by;
        dst[o + 2] = (src[a + 2] * wa + src[b + 2] * wb + src[c + 2] * wc + src[d + 2] * wd) * by;
        dst[o + 3] = alpha; // these arrays round by themselves
      }
    }
  }
}
