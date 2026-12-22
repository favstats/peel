// Outlines written like SVG paths (M, L, Q, C and Z, absolute only), and turned into points that any style can redraw.

const TAU = Math.PI * 2;
const n = v => +v.toFixed(4);

/** Moves, turns and scales a path. flip mirrors it left to right first. */
export function shift(d, { x = 0, y = 0, scale = 1, turn = 0, flip = false }) {
  const [cos, sin] = [Math.cos(turn) * scale, Math.sin(turn) * scale];
  return d.replace(/(-?[\d.]+)[ ,]*(-?[\d.]+)/g, (_, a, b) => {
    const [px, py] = [flip ? -a : +a, +b];
    return `${n(px * cos - py * sin + x)} ${n(px * sin + py * cos + y)} `;
  });
}
/** A path and its mirror image. */
export const both = d => d + shift(d, { flip: true });

export function oval(x, y, rx, ry = rx, turn = 0) {
  const k = 0.5523;
  return shift(`M${rx} 0C${rx} ${n(k * ry)} ${n(k * rx)} ${ry} 0 ${ry}C${n(-k * rx)} ${ry} ${-rx} ${n(k * ry)} ${-rx} 0C${-rx} ${n(-k * ry)} ${n(-k * rx)} ${-ry} 0 ${-ry}C${n(k * rx)} ${-ry} ${rx} ${n(-k * ry)} ${rx} 0Z`, { x, y, turn });
}
export function star(x, y, r, inner = 0.5, points = 5, turn = 0) {
  const at = Array.from({ length: points * 2 }, (_, i) => {
    const a = (i / (points * 2)) * TAU - TAU / 4 + turn;
    const far = i % 2 ? r * inner : r;
    return `${n(x + Math.cos(a) * far)} ${n(y + Math.sin(a) * far)}`;
  });
  return `M${at.join('L')}Z`;
}
export const heart = (x, y, r, turn = 0) => shift('M0 .92C-1.5-.12-.85-1.15 0-.42C.85-1.15 1.5-.12 0 .92Z', { x, y, scale: r, turn });
/** The same shape repeated around a point, like petals. */
export const ring = (count, make) => Array.from({ length: count }, (_, i) => make((i / count) * TAU, i)).join('');

const STEPS = 14;

/** Points along a path: [{ points: [[x, y]], closed }]. */
export function trace(d) {
  const out = [];
  let run = null;
  for (const [, op, rest] of d.matchAll(/([MLQCZ])([^MLQCZ]*)/g)) {
    const v = (rest.match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number);
    if (op === 'M') { run = { points: [[v[0], v[1]]], closed: false }; out.push(run); continue; }
    if (op === 'Z') { run.closed = true; continue; }
    const [x0, y0] = run.points[run.points.length - 1];
    if (op === 'L') run.points.push([v[0], v[1]]);
    else {
      for (let i = 1; i <= STEPS; i++) {
        const t = i / STEPS;
        const u = 1 - t;
        run.points.push(op === 'Q'
          ? [u * u * x0 + 2 * u * t * v[0] + t * t * v[2], u * u * y0 + 2 * u * t * v[1] + t * t * v[3]]
          : [u ** 3 * x0 + 3 * u * u * t * v[0] + 3 * u * t * t * v[2] + t ** 3 * v[4], u ** 3 * y0 + 3 * u * u * t * v[1] + 3 * u * t * t * v[3] + t ** 3 * v[5]]);
      }
    }
  }
  return out;
}

export function edges(parts) {
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const { d, line = 0, letters, around } of parts) {
    if (letters) {
      for (const side of ['left', 'top']) box[side] = Math.min(box[side], around[side]);
      for (const side of ['right', 'bottom']) box[side] = Math.max(box[side], around[side]);
      continue;
    }
    for (const { points } of trace(d)) {
      for (const [x, y] of points) {
        box.left = Math.min(box.left, x - line / 2); box.right = Math.max(box.right, x + line / 2);
        box.top = Math.min(box.top, y - line / 2); box.bottom = Math.max(box.bottom, y + line / 2);
      }
    }
  }
  return box;
}
