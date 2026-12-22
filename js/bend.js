// Bends a picture softly, as if it were rubber. Works out where every pixel comes from, so there are no seams.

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

/**
 * Lays a picture down as if it were cloth on a net: `place` says where every knot goes, and the picture stretches in between.
 * It may end up on top of itself or of what's already there.
 * @param from   { data, width, height, filled }: the picture, with `fz` pixels per unit, its corner at (fx, fy).
 *               `filled` remembers which meshes have anything in them
 * @param rect   { left, top, right, bottom }: the part of the picture to lay down, in units
 * @param place  (x, y, out) => how far the point (x, y) goes
 */
export function drape(from, [fx, fy, fz], to, [tx, ty, tz], rect, place, step = 5) {
  const cols = Math.max(1, Math.ceil((rect.right - rect.left) / step));
  const rows = Math.max(1, Math.ceil((rect.bottom - rect.top) / step));
  const [cw, ch] = [(rect.right - rect.left) / cols, (rect.bottom - rect.top) / rows];
  const across = cols + 1;
  const net = new Float64Array(across * (rows + 1) * 4); // where every knot is on the result, and in the picture
  const moved = [0, 0];
  for (let j = 0, n = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++, n += 4) {
      const [x, y] = [rect.left + i * cw, rect.top + j * ch];
      place(x, y, moved);
      net[n] = (x + moved[0] - tx) * tz; net[n + 1] = (y + moved[1] - ty) * tz;
      net[n + 2] = (x - fx) * fz - 0.5; net[n + 3] = (y - fy) * fz - 0.5;
    }
  }
  if (from.filled?.length !== cols * rows) {
    from.filled = new Uint8Array(cols * rows);
    for (let j = 0, n = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++, n++) {
        const a = (j * across + i) * 4;
        const b = a + (across + 1) * 4;
        const [x0, x1] = [Math.max(0, Math.floor(net[a + 2]) - 1), Math.min(from.width - 1, Math.ceil(net[b + 2]) + 1)];
        const [y0, y1] = [Math.max(0, Math.floor(net[a + 3]) - 1), Math.min(from.height - 1, Math.ceil(net[b + 3]) + 1)];
        search: for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (from.data[(y * from.width + x) * 4 + 3]) { from.filled[n] = 1; break search; }
      }
    }
  }
  for (let j = 0, n = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++, n++) {
      if (!from.filled[n]) continue;
      const a = (j * across + i) * 4;
      const c = a + across * 4;
      triangle(from, to, net, a, a + 4, c);
      triangle(from, to, net, a + 4, c + 4, c);
    }
  }
}

/** One half of a mesh. Neighbours share their edges exactly, so every pixel is drawn once. */
function triangle({ data: src, width: sw, height: sh }, { data: dst, width: w, height: h }, net, a, b, c) {
  const [ax, ay, bx, by, cx, cy] = [net[a], net[a + 1], net[b], net[b + 1], net[c], net[c + 1]];
  const det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
  if (Math.abs(det) < 1e-6) return;
  const top = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5));
  const bottom = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy) - 0.5) - 1);
  // How the place in the picture changes with every pixel to the right, and every one down.
  const [ub, uc, vb, vc] = [net[b + 2] - net[a + 2], net[c + 2] - net[a + 2], net[b + 3] - net[a + 3], net[c + 3] - net[a + 3]];
  const ux = (ub * (cy - ay) - uc * (by - ay)) / det;
  const uy = (uc * (bx - ax) - ub * (cx - ax)) / det;
  const vx = (vb * (cy - ay) - vc * (by - ay)) / det;
  const vy = (vc * (bx - ax) - vb * (cx - ax)) / det;
  for (let y = top; y <= bottom; y++) {
    const line = y + 0.5;
    let left = Infinity;
    let right = -Infinity;
    for (let e = 0; e < 3; e++) {
      let p = e === 0 ? a : e === 1 ? b : c;
      let q = e === 0 ? b : e === 1 ? c : a;
      if (net[p + 1] > net[q + 1] || (net[p + 1] === net[q + 1] && p > q)) { const s = p; p = q; q = s; }
      if (net[p + 1] > line || net[q + 1] <= line) continue;
      const x = net[p] + ((line - net[p + 1]) / (net[q + 1] - net[p + 1])) * (net[q] - net[p]);
      if (x < left) left = x;
      if (x > right) right = x;
    }
    const start = Math.max(0, Math.ceil(left - 0.5));
    const end = Math.min(w, Math.ceil(right - 0.5));
    let U = net[a + 2] + ux * (start + 0.5 - ax) + uy * (line - ay);
    let V = net[a + 3] + vx * (start + 0.5 - ax) + vy * (line - ay);
    for (let x = start, o = (y * w + start) * 4; x < end; x++, o += 4, U += ux, V += vx) {
      const ix = Math.floor(U);
      const iy = Math.floor(V);
      if (ix < 0 || iy < 0 || ix >= sw - 1 || iy >= sh - 1) continue;
      const i = (iy * sw + ix) * 4;
      const k = i + sw * 4;
      const u = U - ix;
      const v = V - iy;
      const wa = (1 - u) * (1 - v) * src[i + 3];
      const wb = u * (1 - v) * src[i + 7];
      const wc = (1 - u) * v * src[k + 3];
      const wd = u * v * src[k + 7];
      const alpha = wa + wb + wc + wd;
      if (alpha < 0.5) continue;
      const under = alpha > 254.5 ? 0 : dst[o + 3] * (1 - alpha / 255);
      const by1 = 1 / (alpha + under);
      dst[o] = (src[i] * wa + src[i + 4] * wb + src[k] * wc + src[k + 4] * wd + dst[o] * under) * by1;
      dst[o + 1] = (src[i + 1] * wa + src[i + 5] * wb + src[k + 1] * wc + src[k + 5] * wd + dst[o + 1] * under) * by1;
      dst[o + 2] = (src[i + 2] * wa + src[i + 6] * wb + src[k + 2] * wc + src[k + 6] * wd + dst[o + 2] * under) * by1;
      dst[o + 3] = alpha + under;
    }
  }
}
