// The shapes of Photoshop's layer effects, as planes of coverage (0..1 per pixel).
// Sizes are in rendered pixels. Shadow, glow and spread measurements follow psd-tools.
import { alphaOf, distanceField, boxBlur } from './raster.js';
import { contourFunction } from './curves.js';

export const active = list => (Array.isArray(list) ? list : list ? [list] : []).filter(e => e.enabled !== false && e.present !== false);
const clamp = v => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Grow a silhouette by a number of pixels, starting from its faintest edge. */
function spread(alpha, w, h, grow) {
  const solid = Float32Array.from(alpha, a => (a > 1 / 255 ? 1 : 0));
  const distance = distanceField(solid, w, h);
  return Float32Array.from(alpha, (a, i) => Math.max(Math.min(1, a * 128), clamp(grow + 0.5 - distance[i])));
}

function moved(plane, w, h, dx, dy, outside = 0) {
  if (!dx && !dy) return plane;
  const out = new Float32Array(plane.length);
  const x0 = Math.floor(dx);
  const y0 = Math.floor(dy);
  const fx = dx - x0;
  const fy = dy - y0;
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? outside : plane[y * w + x]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = x - x0;
      const sy = y - y0;
      let v = at(sx, sy) * (1 - fx) * (1 - fy);
      if (fx) v += at(sx - 1, sy) * fx * (1 - fy);
      if (fy) v += at(sx, sy - 1) * (1 - fx) * fy;
      if (fx && fy) v += at(sx - 1, sy - 1) * fx * fy;
      out[y * w + x] = v;
    }
  }
  return out;
}

/** A silhouette spread, blurred and moved: the body of every shadow and soft glow. */
export function shadow(alpha, w, h, { size, choke = 0, dx = 0, dy = 0 }) {
  const grow = size * clamp(choke);
  let plane = grow > 0 ? spread(alpha, w, h, grow) : alpha;
  plane = boxBlur(plane, w, h, (size - grow) * BLUR, 2);
  return moved(plane, w, h, dx, dy);
}
const BLUR = 0.52; // half-width of each of the two averaging passes, per pixel of size

export function outerGlow(alpha, w, h, { size, choke = 0, range = 0.5, precise }) {
  const gain = 1 / Math.min(1, Math.max(0.01, range));
  let plane;
  if (precise) {
    const grow = size * clamp(choke);
    const distance = distanceField(Float32Array.from(alpha, a => (a > 0 ? 1 : 0)), w, h);
    plane = Float32Array.from(distance, d => clamp(1 - Math.max(d + 0.5 - grow, 0) / (size - grow + 1)) * 0.5);
  } else plane = shadow(alpha, w, h, { size, choke });
  return plane.map(v => Math.min(1, v * gain));
}

const inverse = alpha => alpha.map(a => 1 - a);

export function innerShadow(alpha, w, h, options) {
  // Outside the plane counts as outside the layer, so the inverse is padded with solid.
  const { size, dx = 0, dy = 0 } = options;
  const pad = Math.ceil(size + Math.max(Math.abs(dx), Math.abs(dy))) + 2;
  const W = w + pad * 2;
  const H = h + pad * 2;
  const big = new Float32Array(W * H).fill(1);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) big[(y + pad) * W + x + pad] = 1 - alpha[y * w + x];
  const cast = shadow(big, W, H, options);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = cast[(y + pad) * W + x + pad];
  return out;
}

export function innerGlow(alpha, w, h, { size, choke = 0, range = 0.5, precise, center }) {
  const gain = 1 / Math.min(1, Math.max(0.01, range));
  let plane;
  if (precise) {
    const grow = size * clamp(choke);
    const distance = distanceField(alpha, w, h, { inside: true });
    plane = Float32Array.from(distance, d => clamp(1 - Math.max(d + 0.5 - grow, 0) / (size - grow + 1)) * 0.5);
  } else plane = innerShadow(alpha, w, h, { size, choke });
  return plane.map(v => (center ? 1 - Math.min(1, v * gain) : Math.min(1, v * gain)));
}

export function satin(alpha, w, h, { size, distance, angle, invert = true, contour }) {
  const dx = -Math.cos(angle) * distance;
  const dy = Math.sin(angle) * distance;
  // Both copies slide in from beyond the layer's own box, so work on a roomier sheet.
  const pad = Math.ceil(size * BLUR * 2 + distance) + 1;
  const W = w + pad * 2;
  const H = h + pad * 2;
  const sheet = new Float32Array(W * H);
  for (let y = 0; y < h; y++) sheet.set(alpha.subarray(y * w, (y + 1) * w), (y + pad) * W + pad);
  const soft = boxBlur(sheet, W, H, size * BLUR, 2);
  const trim = plane => {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) out.set(plane.subarray((y + pad) * W + pad, (y + pad) * W + pad + w), y * w);
    return out;
  };
  const a = trim(moved(soft, W, H, dx, dy));
  const b = trim(moved(soft, W, H, -dx, -dy));
  const curve = contourFunction(contour);
  return a.map((v, i) => {
    let d = Math.abs(v - b[i]);
    if (curve) d = curve(d);
    return invert ? 1 - d : d;
  });
}

/**
 * The band a stroke covers. `band` is all of it, `inside` the part within the traced edge,
 * and `distance` runs from the edge outwards (negative inside).
 */
export function strokeBand(alpha, w, h, size, position) {
  const high = position === 'inside' ? 0 : position === 'center' ? size / 2 : size;
  const low = high - size;
  const out = distanceField(alpha, w, h);
  const into = distanceField(alpha, w, h, { inside: true });
  const distance = Float32Array.from(alpha, (a, i) => (a >= 0.5 ? -into[i] : out[i]));
  const part = (d, lo, hi) => clamp(hi + 0.5 - d) * clamp(d - lo + 0.5);
  const band = distance.map(d => part(d, low, high));
  let inside = band;
  if (low >= 0) inside = new Float32Array(band.length);
  else if (high > 0) {
    inside = band.map((v, i) => {
      const a = part(distance[i], low, 0);
      const b = part(distance[i], 0, high);
      return a + b > 0 ? (v * a) / (a + b) : 0;
    });
  }
  return { band, inside, distance, high, low };
}

/** Light and shade of a bevel: the layer read as a raised surface lit from one side. */
export function bevel(alpha, w, h, { size, soften = 0, depth = 1, angle, altitude, style, technique, direction, contour, shapeContour }) {
  const inner = style !== 'outer bevel';
  const outer = style !== 'inner bevel';
  const both = inner && outer;
  const span = Math.max(0.5, both ? size / 2 : size); // an emboss is shared between both sides of the edge
  let height;
  if (technique === 'smooth' || !technique) {
    // The blurred silhouette is the surface. Matches Photoshop's renders to within a level or two.
    height = boxBlur(alpha, w, h, span / 2, 2);
  } else {
    const into = inner ? distanceField(alpha, w, h, { inside: true }) : null;
    const out = outer ? distanceField(alpha, w, h) : null;
    height = new Float32Array(alpha.length);
    for (let i = 0; i < height.length; i++) {
      const signed = alpha[i] >= 0.5 ? (into ? into[i] : span) : out ? -out[i] : 0;
      height[i] = both ? clamp((signed + span) / (2 * span)) : inner ? clamp(signed / span) : clamp(1 + signed / span);
    }
    if (technique === 'chisel soft') height = boxBlur(height, w, h, 1.5, 2);
  }
  const shape = contourFunction(shapeContour);
  if (shape) height = height.map(shape);
  if (style === 'pillow emboss') height = height.map((v, i) => (alpha[i] >= 0.5 ? v : 1 - v));
  if (soften > 0.5) height = boxBlur(height, w, h, soften / 2, 2);

  const rise = span * depth * (direction === 'down' ? -1 : 1);
  const lx = Math.cos(angle) * Math.cos(altitude);
  const ly = -Math.sin(angle) * Math.cos(altitude);
  const lz = Math.sin(altitude);
  const gloss = contourFunction(contour);
  const light = new Float32Array(alpha.length);
  const shade = new Float32Array(alpha.length);
  const at = (x, y) => height[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const nx = ((at(x - 1, y) - at(x + 1, y)) / 2) * rise;
      const ny = ((at(x, y - 1) - at(x, y + 1)) / 2) * rise;
      if (!nx && !ny && !gloss) continue;
      let v = Math.max(0, (nx * lx + ny * ly + lz) / Math.hypot(nx, ny, 1));
      if (gloss) v = gloss(v);
      const i = y * w + x;
      if (v > lz) light[i] = (v - lz) / Math.max(1e-6, 1 - lz);
      else shade[i] = (lz - v) / Math.max(1e-6, lz);
    }
  }
  return { light, shade };
}

export function applyContour(plane, contour) {
  const curve = contourFunction(contour);
  return curve ? plane.map(curve) : plane;
}
export { alphaOf, inverse };
