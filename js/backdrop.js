// Plain backgrounds: spots a picture sitting on one flat colour, and makes that colour see-through.

const CLOSE = 30; // how far a colour may stray and still count as background; JPEGs are never perfectly flat

const apart = (d, p, c) => Math.hypot(d[p] - c[0], d[p + 1] - c[1], d[p + 2] - c[2]);

function* border(w, h) {
  for (let x = 0; x < w; x++) { yield x; yield (h - 1) * w + x; }
  for (let y = 1; y < h - 1; y++) { yield y * w; yield y * w + w - 1; }
}

/** The flat colour around the edge of an opaque picture as [r, g, b], or null. The artwork may touch part of the edge. */
export function findBackdrop(d, w, h) {
  if (w < 4 || h < 4) return null;
  const counts = new Map();
  let total = 0;
  // After shrinking, the last row and column can be fractional and so look see-through. Those are left out.
  const edge = [];
  for (let x = 0; x < w - 1; x++) edge.push(x, (h - 2) * w + x);
  for (let y = 1; y < h - 2; y++) edge.push(y * w, y * w + w - 2);
  for (const i of edge) {
    const p = i * 4;
    if (d[p + 3] < 250) return null;
    total++;
    const key = (d[p] >> 4) << 8 | (d[p + 1] >> 4) << 4 | d[p + 2] >> 4;
    const c = counts.get(key) ?? [0, 0, 0, 0];
    c[0] += d[p]; c[1] += d[p + 1]; c[2] += d[p + 2]; c[3]++;
    counts.set(key, c);
  }
  const top = [...counts.values()].reduce((a, b) => (b[3] > a[3] ? b : a), [0, 0, 0, 0]);
  const colour = [0, 1, 2].map(k => top[k] / top[3]);
  let near = 0;
  for (const i of edge) if (apart(d, i * 4, colour) < CLOSE) near++;
  return near / total > 0.6 ? colour : null;
}

/** Clears the backdrop inwards from the edge, in place. The same colour inside the drawing stays. */
export function eraseBackdrop(d, w, h, colour) {
  const gone = new Uint8Array(w * h);
  const stack = [];
  const visit = i => { if (!gone[i] && (d[i * 4 + 3] === 0 || apart(d, i * 4, colour) < CLOSE)) { gone[i] = 1; stack.push(i); } };
  for (const i of border(w, h)) visit(i);
  while (stack.length) {
    const i = stack.pop();
    const x = i % w;
    if (x > 0) visit(i - 1);
    if (x < w - 1) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i < w * (h - 1)) visit(i + w);
  }
  // Pixels along the cut are a mix of drawing and background. Work out how much of each, and keep only the drawing's part.
  const edits = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (gone[i]) continue;
      let touching = false;
      let best = i;
      let far = apart(d, i * 4, colour);
      for (let v = Math.max(0, y - 2); v <= Math.min(h - 1, y + 2); v++) {
        for (let u = Math.max(0, x - 2); u <= Math.min(w - 1, x + 2); u++) {
          const j = v * w + u;
          if (gone[j]) { touching ||= Math.abs(u - x) + Math.abs(v - y) <= 2; continue; }
          const a = apart(d, j * 4, colour);
          if (a > far) { far = a; best = j; }
        }
      }
      if (touching && best !== i) edits.push([i, best, apart(d, i * 4, colour) / far]);
    }
  }
  const source = d.slice();
  for (const [i, from, share] of edits) {
    const p = i * 4;
    for (let k = 0; k < 3; k++) d[p + k] = source[from * 4 + k];
    d[p + 3] = 255 * share;
  }
  for (let i = 0; i < gone.length; i++) if (gone[i]) d[i * 4 + 3] = 0;
}
