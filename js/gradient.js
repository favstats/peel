// Photoshop gradients: the colour ramp, and where each pixel falls on it.
// Interpolation methods follow what psd-tools measured from Photoshop's own renders.
import { toRgb, toLinear, toGamma, toOklab, fromOklab, clamp } from './colour.js';

export const RAMP = 2048;
const same = v => v;
const SPACES = {
  classic: [same, same],
  linear: [rgb => rgb.map(toLinear), rgb => rgb.map(v => clamp(toGamma(clamp(v))))],
  perceptual: [toOklab, fromOklab],
};

/** Interpolate stops ({ at, value: number[], midpoint }) with each segment eased towards an S-curve by `bend`. */
function stepped(stops, bend) {
  const s = [...stops].sort((a, b) => a.at - b.at);
  return t => {
    if (t < s[0].at) return s[0].value;
    let i = 0;
    while (i < s.length - 1 && t >= s[i + 1].at) i++;
    if (i === s.length - 1) return s[i].value;
    const a = s[i];
    const b = s[i + 1];
    let u = (t - a.at) / (b.at - a.at);
    const m = Math.min(0.95, Math.max(0.05, b.midpoint));
    if (m !== 0.5) u = u < m ? (0.5 * u) / m : 0.5 + (0.5 * (u - m)) / (1 - m);
    u = (1 - bend) * u + bend * u * u * (3 - 2 * u);
    return a.value.map((v, c) => v + u * (b.value[c] - v));
  };
}

/** The "Smooth" method: a spline through the stops and the middles between them, mixed in OKLab. */
function smoothRamp(stops) {
  const sorted = [...stops].sort((a, b) => a.at - b.at).map(s => [s.at, ...toOklab(s.value)]);
  const knots = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i][0] > sorted[i - 1][0]) knots.push(sorted[i].map((v, c) => (v + sorted[i - 1][c]) / 2));
    knots.push(sorted[i]);
  }
  const chords = knots.slice(1).map((k, i) => k.map((v, c) => v - knots[i][c]));
  const ends = [0.75, 0.45, 0.45, 0.45];
  const flat = c => c.slice(1).every(v => Math.abs(v) < 1e-9);
  const tangents = knots.map((_, i) => {
    if (i === 0) return chords[0].map((v, c) => v * ends[c]);
    if (i === knots.length - 1) return chords[i - 1].map((v, c) => v * ends[c]);
    const before = chords[i - 1];
    const after = chords[i];
    const rb = Math.sqrt(before[0]);
    const ra = Math.sqrt(after[0]);
    const share = rb + ra > 0 ? ra / (rb + ra) : 0.5;
    const fb = flat(before);
    const fa = flat(after);
    return before.map((v, c) => ((fb || fa) && c ? 0 : share * (fb ? 0 : v) + (1 - share) * (fa ? 0 : after[c])));
  });
  const samples = Math.max(16, Math.ceil(2048 / chords.length));
  const at = [];
  const colours = [];
  chords.forEach((_, i) => {
    const p = knots[i];
    const q = knots[i + 1];
    for (let j = 0; j < samples; j++) {
      const t = j / (samples - 1);
      const h = [2 * t ** 3 - 3 * t ** 2 + 1, t ** 3 - 2 * t ** 2 + t, -2 * t ** 3 + 3 * t ** 2, t ** 3 - t ** 2];
      const v = p.map((_, c) => h[0] * p[c] + h[1] * tangents[i][c] + h[2] * q[c] + h[3] * tangents[i + 1][c]);
      at.push(Math.max(at[at.length - 1] ?? 0, Math.min(q[0], Math.max(p[0], v[0]))));
      colours.push(fromOklab(v.slice(1)));
    }
  });
  return t => {
    if (t <= at[0]) return colours[0];
    if (t >= at[at.length - 1]) return colours[colours.length - 1];
    let lo = 0;
    let hi = at.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (at[mid] > t) hi = mid; else lo = mid; }
    const u = at[hi] > at[lo] ? (t - at[lo]) / (at[hi] - at[lo]) : 1;
    return colours[lo].map((v, c) => v + u * (colours[hi][c] - v));
  };
}

/** Noise gradients are random; this keeps their range, seed and roughness, not the exact bands. */
function noiseRamp({ randomSeed = 1, roughness = 0.5, min = [0, 0, 0, 0], max = [1, 1, 1, 1], colorModel, addTransparency }) {
  let seed = (randomSeed || 1) >>> 0;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
  const unit = Math.max(...max) > 1 ? 100 : 1;
  const channels = [0, 1, 2, 3].map(c => {
    const from = (min[c] ?? 0) / unit;
    const to = (max[c] ?? 1) / unit;
    const points = Array.from({ length: 33 }, () => from + (to - from) * random());
    const calm = 1 - Math.min(1, roughness > 1 ? roughness / 100 : roughness);
    return t => {
      const p = t * 32;
      const i = Math.min(31, Math.floor(p));
      const v = points[i] + (p - i) * (points[i + 1] - points[i]);
      const wide = points[i & ~7] + ((p - (i & ~7)) / 8) * (points[(i & ~7) + 8] - points[i & ~7]);
      return v + calm * (wide - v);
    };
  });
  return t => {
    const v = channels.map(f => f(t));
    let rgb = v.slice(0, 3);
    if (colorModel === 'hsb') rgb = toRgb({ h: v[0], s: v[1], b: v[2] }).map(x => x / 255);
    if (colorModel === 'lab') rgb = toRgb({ l: v[0], a: v[1] * 2 - 1, b: v[2] * 2 - 1 }).map(x => x / 255);
    return [...rgb, addTransparency ? v[3] : 1];
  };
}

/** Lookup table of RAMP + 1 entries: r, g, b, a in 0..1. */
export function gradientRamp(gradient, { reverse = false, method } = {}) {
  const table = new Float32Array((RAMP + 1) * 4);
  let colour;
  let alpha = () => [1];
  if ((gradient.type ?? gradient.gradientType) === 'noise') {
    const noise = noiseRamp(gradient);
    colour = noise;
    alpha = t => [noise(t)[3]];
  } else {
    const stops = (gradient.colorStops ?? []).map(s => ({ at: s.location, midpoint: s.midpoint ?? 0.5, value: toRgb(s.color).map(v => clamp(v / 255)) }));
    if (!stops.length) stops.push({ at: 0, midpoint: 0.5, value: [0, 0, 0] });
    let smoothness = gradient.smoothness ?? 1;
    if (smoothness > 1) smoothness /= 4096;
    if (method === 'smooth' && stops.length > 1) colour = smoothRamp(stops);
    else {
      const [into, back] = SPACES[method] ?? SPACES.classic;
      const mix = stepped(stops.map(s => ({ ...s, value: into(s.value) })), SPACES[method] ? smoothness / 2 : 0);
      colour = t => back(mix(t));
    }
    const fades = (gradient.opacityStops ?? []).map(s => ({ at: s.location, midpoint: s.midpoint ?? 0.5, value: [s.opacity] }));
    if (fades.length) alpha = stepped(fades, 0);
  }
  for (let i = 0; i <= RAMP; i++) {
    const t = (reverse ? RAMP - i : i) / RAMP;
    const c = colour(t);
    table.set([clamp(c[0]), clamp(c[1]), clamp(c[2]), clamp(alpha(t)[0])], i * 4);
  }
  return table;
}

/**
 * Where a document point falls on the gradient, 0..1.
 * @param box  the area the gradient is stretched over, in document pixels
 */
export function gradientPosition({ style = 'linear', angle = 0, scale = 1, offset }, box) {
  const w = Math.max(1, box.right - box.left);
  const h = Math.max(1, box.bottom - box.top);
  const cx = (box.left + box.right) / 2 + (offset?.x ?? 0) * w;
  const cy = (box.top + box.bottom) / 2 + (offset?.y ?? 0) * h;
  const theta = (angle * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  // The line through the middle at this angle, cut off where it leaves the box.
  const length = Math.min(w / Math.max(1e-9, Math.abs(cos)), h / Math.max(1e-9, Math.abs(sin))) * Math.max(0.001, scale);
  const along = (x, y) => ((x - cx) * cos - (y - cy) * sin) / length;
  const across = (x, y) => ((x - cx) * sin + (y - cy) * cos) / length;
  switch (style) {
    case 'radial': return (x, y) => (2 * Math.hypot(x - cx, y - cy)) / length;
    case 'reflected': return (x, y) => 2 * Math.abs(along(x, y));
    case 'diamond': return (x, y) => 2 * (Math.abs(along(x, y)) + Math.abs(across(x, y)));
    case 'angle': return (x, y) => {
      const t = (Math.atan2(y - cy, x - cx) + theta) / (2 * Math.PI);
      return t - Math.floor(t);
    };
    default: return (x, y) => along(x, y) + 0.5;
  }
}
