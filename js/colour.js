// Colour conversions and Photoshop's blend modes, on plain numbers.
// Every channel is 0..1 unless a comment says otherwise.

const clamp = v => (v < 0 ? 0 : v > 1 ? 1 : v);

export const toLinear = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const toGamma = v => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

/** CIE Lab (D50, l 0..100) to sRGB 0..255. */
export function labToRgb(l, a, b) {
  const fy = (l + 16) / 116;
  const f = t => (t > 6 / 29 ? t ** 3 : (t - 4 / 29) * 3 * (6 / 29) ** 2);
  const x = 0.9642 * f(fy + a / 500);
  const y = f(fy);
  const z = 0.8249 * f(fy - b / 200);
  return [
    3.1338561 * x - 1.6168667 * y - 0.4906146 * z,
    -0.9787684 * x + 1.9161415 * y + 0.033454 * z,
    0.0719453 * x - 0.2289914 * y + 1.4052427 * z,
  ].map(v => 255 * clamp(toGamma(clamp(v))));
}

/** Any colour ag-psd returns, as [r, g, b] in 0..255. */
export function toRgb(color) {
  if (!color) return [0, 0, 0];
  if ('r' in color) return [color.r, color.g, color.b];
  if ('fr' in color) return [color.fr * 255, color.fg * 255, color.fb * 255];
  if ('l' in color) return labToRgb(color.l * 100, color.a * 128, color.b * 128);
  if ('h' in color) {
    const { h, s, b } = color;
    const f = n => {
      const k = (n + h * 6) % 6;
      return 255 * (b - b * s * Math.max(0, Math.min(k, 4 - k, 1)));
    };
    return [f(5), f(3), f(1)];
  }
  if ('c' in color) {
    const k = 1 - color.k / 255;
    return [color.c, color.m, color.y].map(v => 255 * (1 - v / 255) * k);
  }
  if ('k' in color) return [color.k, color.k, color.k];
  return [0, 0, 0];
}

export const luma = (r, g, b) => 0.3 * r + 0.59 * g + 0.11 * b;

/** Shift a colour to a luminosity, pulling it back into range the way Photoshop does. */
export function setLuma(out, r, g, b, target) {
  const d = target - luma(r, g, b);
  r += d; g += d; b += d;
  const l = luma(r, g, b);
  const low = Math.min(r, g, b);
  const high = Math.max(r, g, b);
  if (low < 0) {
    const k = l / (l - low + 1e-9);
    r = l + (r - l) * k; g = l + (g - l) * k; b = l + (b - l) * k;
  }
  if (high > 1) {
    const k = (1 - l) / (high - l + 1e-9);
    r = l + (r - l) * k; g = l + (g - l) * k; b = l + (b - l) * k;
  }
  out[0] = clamp(r); out[1] = clamp(g); out[2] = clamp(b);
}

function setSaturation(out, r, g, b, target) {
  const low = Math.min(r, g, b);
  const range = Math.max(r, g, b) - low;
  const k = range > 0 ? target / range : 0;
  out[0] = (r - low) * k; out[1] = (g - low) * k; out[2] = (b - low) * k;
}
const saturationOf = (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b);

// b = what's below, s = this layer.
const burn = (b, s) => (b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s));
const dodge = (b, s) => (b <= 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s)));
const hardLight = (b, s) => (s <= 0.5 ? 2 * b * s : b + 2 * s - 1 - b * (2 * s - 1));
const near = 1e-6;

/** Modes that treat each channel on its own. */
export const CHANNEL_MODES = {
  multiply: (b, s) => b * s,
  screen: (b, s) => b + s - b * s,
  overlay: (b, s) => hardLight(s, b),
  'hard light': hardLight,
  'soft light': (b, s) => {
    if (s <= 0.5) return b - (1 - 2 * s) * b * (1 - b);
    const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
    return b + (2 * s - 1) * (d - b);
  },
  darken: Math.min,
  lighten: Math.max,
  difference: (b, s) => Math.abs(b - s),
  exclusion: (b, s) => b + s - 2 * b * s,
  'color burn': burn,
  'color dodge': dodge,
  'linear burn': (b, s) => Math.max(0, b + s - 1),
  'linear dodge': (b, s) => Math.min(1, b + s),
  'linear light': (b, s) => clamp(b + 2 * s - 1),
  // At the ends the layer wins over what's below, unlike plain burn and dodge.
  'vivid light': (b, s) => (s <= 0 ? 0 : s >= 1 ? 1 : s <= 0.5 ? 1 - Math.min(1, (1 - b) / (2 * s)) : Math.min(1, b / (2 - 2 * s))),
  'pin light': (b, s) => (s <= 0.5 ? Math.min(b, 2 * s) : Math.max(b, 2 * s - 1)),
  'hard mix': (b, s) => (b + s > 1 + near || (b + s > 1 - near && b > 0.5) ? 1 : 0),
  subtract: (b, s) => Math.max(0, b - s),
  divide: (b, s) => (s <= 0 ? (b <= 0 ? 0 : 1) : Math.min(1, b / s)),
};

/** Modes that mix all three channels. They write into `out`. */
export const COLOUR_MODES = {
  hue(out, br, bg, bb, sr, sg, sb) {
    setSaturation(out, sr, sg, sb, saturationOf(br, bg, bb));
    setLuma(out, out[0], out[1], out[2], luma(br, bg, bb));
  },
  saturation(out, br, bg, bb, sr, sg, sb) {
    setSaturation(out, br, bg, bb, saturationOf(sr, sg, sb));
    setLuma(out, out[0], out[1], out[2], luma(br, bg, bb));
  },
  color(out, br, bg, bb, sr, sg, sb) { setLuma(out, sr, sg, sb, luma(br, bg, bb)); },
  luminosity(out, br, bg, bb, sr, sg, sb) { setLuma(out, br, bg, bb, luma(sr, sg, sb)); },
  'darker color'(out, br, bg, bb, sr, sg, sb) { pick(out, luma(sr, sg, sb) < luma(br, bg, bb), br, bg, bb, sr, sg, sb); },
  'lighter color'(out, br, bg, bb, sr, sg, sb) { pick(out, luma(sr, sg, sb) > luma(br, bg, bb), br, bg, bb, sr, sg, sb); },
};
function pick(out, source, br, bg, bb, sr, sg, sb) {
  out[0] = source ? sr : br; out[1] = source ? sg : bg; out[2] = source ? sb : bb;
}

// Fill opacity pulls the layer towards these values instead of just thinning it out.
const NEUTRAL = {
  'color burn': 1, 'linear burn': 1, 'color dodge': 0, 'linear dodge': 0,
  difference: 0, 'linear light': 0.5, 'vivid light': 0.5,
};
export const scalesWithFill = mode => mode in NEUTRAL || mode === 'hard mix';

/** The mode's colour function: (out, br,bg,bb, sr,sg,sb, fill) where fill matters only to the modes above. */
export function blendFunction(mode) {
  if (COLOUR_MODES[mode]) return COLOUR_MODES[mode];
  const fn = CHANNEL_MODES[mode];
  if (!fn) return (out, br, bg, bb, sr, sg, sb) => { out[0] = sr; out[1] = sg; out[2] = sb; };
  const n = NEUTRAL[mode];
  const one = mode === 'hard mix'
    ? (b, s, f) => (f >= 1 ? fn(b, s) : f <= 0 ? b : b + (clamp(b + (f / (1 - f)) * (b + s - 1)) - b) / f)
    : n === undefined ? fn : (b, s, f) => (f >= 1 ? fn(b, s) : f <= 0 ? b : b + (fn(b, n + f * (s - n)) - b) / f);
  return (out, br, bg, bb, sr, sg, sb, fill = 1) => {
    out[0] = one(br, sr, fill); out[1] = one(bg, sg, fill); out[2] = one(bb, sb, fill);
  };
}

const LMS = [[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]];
const LAB = [[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]];
const times = (m, v) => m.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
export function invert3(m) {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return [
    [e * i - f * h, c * h - b * i, b * f - c * e],
    [f * g - d * i, a * i - c * g, c * d - a * f],
    [d * h - e * g, b * g - a * h, a * e - b * d],
  ].map(r => r.map(v => v / det));
}
const LMS_BACK = invert3(LMS);
const LAB_BACK = invert3(LAB);
export const toOklab = rgb => times(LAB, times(LMS, rgb.map(toLinear)).map(Math.cbrt));
export const fromOklab = lab => times(LMS_BACK, times(LAB_BACK, lab).map(v => v ** 3)).map(v => clamp(toGamma(clamp(v))));
export { clamp, times };
