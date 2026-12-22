// Smooth curves through points, as Photoshop's Curves panel and contours draw them.

/** Natural cubic spline through [x, y] points (sorted by x). Returns a function, flat beyond the ends. */
export function spline(points) {
  const n = points.length;
  const x = points.map(p => p[0]);
  const y = points.map(p => p[1]);
  if (n === 1) return () => y[0];
  const second = new Float64Array(n);
  const u = new Float64Array(n);
  for (let i = 1; i < n - 1; i++) {
    const s = (x[i] - x[i - 1]) / (x[i + 1] - x[i - 1]);
    const p = s * second[i - 1] + 2;
    second[i] = (s - 1) / p;
    const slope = (y[i + 1] - y[i]) / (x[i + 1] - x[i]) - (y[i] - y[i - 1]) / (x[i] - x[i - 1]);
    u[i] = ((6 * slope) / (x[i + 1] - x[i - 1]) - s * u[i - 1]) / p;
  }
  for (let k = n - 2; k >= 0; k--) second[k] = second[k] * second[k + 1] + u[k];
  return v => {
    if (v <= x[0]) return y[0];
    if (v >= x[n - 1]) return y[n - 1];
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) { const mid = (hi + lo) >> 1; if (x[mid] > v) hi = mid; else lo = mid; }
    const h = x[hi] - x[lo];
    const a = (x[hi] - v) / h;
    const b = (v - x[lo]) / h;
    return a * y[lo] + b * y[hi] + (((a ** 3 - a) * second[lo] + (b ** 3 - b) * second[hi]) * h * h) / 6;
  };
}

/** An effect's contour as 0..1 to 0..1, or null when it's the plain straight line. */
export function contourFunction(contour) {
  const points = (contour?.curve ?? []).map(p => [p.x / 255, p.y / 255, p.curved !== false]);
  if (points.length < 2) return null;
  if (points.length === 2 && points[0][0] === 0 && points[0][1] === 0 && points[1][0] === 1 && points[1][1] === 1) return null;
  // Corner points split the curve into separate smooth pieces.
  const pieces = [];
  let piece = [points[0]];
  for (const p of points.slice(1)) {
    if (p[0] <= piece[piece.length - 1][0]) p[0] = piece[piece.length - 1][0] + 1e-4;
    piece.push(p);
    if (!p[2]) { pieces.push(piece); piece = [p]; }
  }
  if (piece.length > 1) pieces.push(piece);
  const table = new Float32Array(1025);
  const curves = pieces.map(p => ({ end: p[p.length - 1][0], at: spline(p) }));
  for (let i = 0; i <= 1024; i++) {
    const v = i / 1024;
    const { at } = curves.find(c => v <= c.end) ?? curves[curves.length - 1];
    table[i] = Math.min(1, Math.max(0, at(v)));
  }
  return v => table[Math.round(Math.min(1, Math.max(0, v)) * 1024)];
}
