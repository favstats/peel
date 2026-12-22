// Photoshop's adjustment layers as functions on pixels.
// Levels, curves, brightness, exposure, hue/saturation, black & white, posterize, threshold and
// colour lookup follow the formulas psd-tools matched against Photoshop (MIT, Kota Yamaguchi).
import { toRgb, toLinear, toGamma, luma, setLuma, clamp } from './colour.js';
import { spline } from './curves.js';
import { gradientRamp, RAMP } from './gradient.js';
import { deviceLink, cubeLut } from './lut.js';

const table = fn => {
  const t = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) t[i] = Math.round(255 * clamp(fn(i / 255)));
  return t;
};
const applyTables = (all, each = []) => px => {
  for (let i = 0; i < px.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      let v = px[i + c];
      if (each[c]) v = each[c][v];
      px[i + c] = all ? all[v] : v;
    }
  }
};
/** Run a function of (out, r, g, b), all 0..1, over every pixel. Repeated colours are only worked out once. */
const perPixel = fn => px => {
  const out = [0, 0, 0];
  let last = -1;
  for (let i = 0; i < px.length; i += 4) {
    if (!px[i + 3]) continue;
    const key = (px[i] << 16) | (px[i + 1] << 8) | px[i + 2];
    if (key !== last) { fn(out, px[i] / 255, px[i + 1] / 255, px[i + 2] / 255); last = key; }
    px[i] = out[0] * 255; px[i + 1] = out[1] * 255; px[i + 2] = out[2] * 255;
  }
};

function brightnessContrast({ brightness = 0, contrast = 0, useLegacy, meanValue = 127 }) {
  if (useLegacy) {
    const shift = brightness / 255;
    const pivot = meanValue / 255;
    return applyTables(table(contrast > 0
      ? v => (v + shift - pivot) * (100 / Math.max(1e-9, 100 - contrast)) + pivot
      : v => (v - pivot) * ((100 + contrast) / 100) + pivot + shift));
  }
  const b = brightness / 150;
  const c = ((contrast / 100) * 25) / 255;
  const s = spline([[0, 0], [63 / 255, 63 / 255 - c], [191 / 255, 191 / 255 + c], [1, 1]]);
  const m = Math.abs(b);
  const points = [];
  for (let i = 0; i <= 1024; i++) {
    const t = i / 1024;
    const h = 0.5 * (m * (1.65 * t ** 0.35 - t ** 10) + (1 - m) * (1.96 * t ** 0.4 + t ** 4) + t ** 1.25);
    const bump = b * t * (1 - t) * h;
    points.push([t - bump, s(t) + bump]);
  }
  let k = 0;
  return applyTables(table(v => {
    if (v === 0) k = 0;
    while (k < points.length - 2 && points[k + 1][0] < v) k++;
    const [x0, y0] = points[k];
    const [x1, y1] = points[k + 1];
    return y0 + (x1 > x0 ? clamp((v - x0) / (x1 - x0)) : 0) * (y1 - y0);
  }));
}

function levels({ channels = [] }, gray) {
  const curve = l => l && table(v => {
    const span = (l.highlightInput - l.shadowInput) / 255 || 1;
    const raw = l.midtoneInput > 10 ? l.midtoneInput / 100 : l.midtoneInput;
    const gamma = Math.min(9.99, Math.max(0.01, raw || 1));
    const t = clamp((v - l.shadowInput / 255) / span) ** (1 / gamma);
    return (t * (l.highlightOutput - l.shadowOutput) + l.shadowOutput) / 255;
  });
  return perDocumentChannel(channels.map(curve), gray);
}

/** Tables come as [composite, red, green, blue], or [composite, gray]. */
function perDocumentChannel([all, ...each], gray) {
  return gray ? applyTables(all, [each[0], each[0], each[0]]) : applyTables(all, each);
}

function curves({ channels = [], values = [] }, gray) {
  const count = Math.max(channels.length, values.length);
  const tables = Array.from({ length: count }, (_, i) => {
    if (values[i]?.length) return table(v => values[i][Math.round(v * 255)] / 255);
    const points = channels[i];
    if (!points || points.length < 2) return null;
    return table(spline(points.map(p => [p.input / 255, p.output / 255])));
  });
  return perDocumentChannel(tables, gray);
}

function exposure({ exposure: stops = 0, offset = 0, gamma = 1 }, gray) {
  const profile = gray ? 1.75 : 2.2;
  const g = Math.min(9.99, Math.max(0.01, gamma));
  return applyTables(table(v => clamp(v ** profile * 2 ** stops + offset) ** (1 / (g * profile))));
}

function toHsl(r, g, b, out) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  if (d > 1e-9) {
    h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  }
  out[0] = h / 6; out[1] = d > 1e-9 ? d / (1 - Math.abs(2 * l - 1)) : 0; out[2] = l;
}
function fromHsl(h, s, l, out) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const m = l - c / 2;
  const f = n => { const k = (n + h * 6) % 6; return m + c * Math.min(1, Math.max(0, Math.abs(k - 3) - 1)); };
  out[0] = clamp(f(0)); out[1] = clamp(f(4)); out[2] = clamp(f(2));
}

const lighten = (v, amount) => clamp(amount > 0 ? v * (1 - amount) + amount : v * (1 + amount));
const saturate = (s, amount) => clamp(amount > 0 ? s / (1 - amount + 0.01) : s * (1 + amount));

// How two overlapping colour ranges add up their saturation, measured by psd-tools in steps of 10
// from +100 down to -100 on both axes.
const SATURATION_GRID = `
100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100
100 94 92 91 91 90 90 90 90 90 90 89 89 89 89 89 89 89 88 88 88
100 92 89 86 84 83 82 81 81 80 80 79 79 78 78 77 77 76 76 75 74
100 91 86 82 79 77 74 73 71 70 70 68 67 66 65 64 62 61 59 58 56
100 91 84 79 75 71 68 65 63 61 60 58 56 54 52 49 47 44 41 36 32
100 90 83 77 71 66 62 59 55 52 50 47 44 41 37 33 28 22 17 9 -1
100 90 82 74 68 62 57 52 47 43 40 36 31 26 21 13 5 -5 -15 -25 -35
100 90 81 73 65 59 52 46 39 35 30 24 19 11 2 -8 -18 -28 -38 -48 -58
100 90 81 71 63 55 47 39 33 26 20 13 4 -6 -16 -26 -36 -46 -56 -66 -76
100 90 80 70 61 52 43 35 26 17 10 1 -9 -19 -29 -39 -49 -59 -69 -79 -89
100 90 80 70 60 50 40 30 20 10 0 -10 -20 -30 -40 -49 -60 -70 -80 -90 -100
100 89 79 68 58 47 36 24 13 1 -10 -19 -30 -40 -50 -60 -70 -79 -89 -99 -100
100 89 79 67 56 44 31 19 4 -9 -20 -30 -40 -50 -60 -70 -79 -90 -99 -100 -100
100 89 78 66 54 41 26 11 -6 -19 -30 -40 -50 -59 -70 -79 -89 -99 -100 -100 -100
100 89 78 65 52 37 21 2 -16 -29 -40 -50 -60 -70 -79 -90 -99 -100 -100 -100 -100
100 89 77 64 49 33 13 -8 -26 -39 -49 -60 -70 -79 -90 -99 -100 -100 -100 -100 -100
100 89 77 62 47 28 5 -18 -36 -49 -60 -70 -79 -89 -99 -100 -100 -100 -100 -100 -100
100 89 76 61 44 22 -5 -28 -46 -59 -70 -79 -90 -99 -100 -100 -100 -100 -100 -100 -100
100 88 76 59 41 17 -15 -38 -56 -69 -80 -89 -99 -100 -100 -100 -100 -100 -100 -100 -100
100 88 75 58 36 9 -25 -48 -66 -79 -90 -99 -100 -100 -100 -100 -100 -100 -100 -100 -100
100 88 74 56 32 -1 -35 -58 -76 -89 -100 -100 -100 -100 -100 -100 -100 -100 -100 -100 -100`.trim().split(/\s+/).map(v => v / 100);
function addSaturation(a, b) {
  const x = (1 - Math.max(-1, Math.min(1, a))) * 10;
  const y = (1 - Math.max(-1, Math.min(1, b))) * 10;
  const i = Math.min(19, Math.floor(x));
  const j = Math.min(19, Math.floor(y));
  const at = (p, q) => SATURATION_GRID[p * 21 + q];
  const u = x - i;
  const v = y - j;
  return (at(i, j) * (1 - v) + at(i, j + 1) * v) * (1 - u) + (at(i + 1, j) * (1 - v) + at(i + 1, j + 1) * v) * u;
}
const RANGES = { reds: [315, 345, 15, 45], yellows: [15, 45, 75, 105], greens: [75, 105, 135, 165], cyans: [135, 165, 195, 225], blues: [195, 225, 255, 285], magentas: [255, 285, 315, 345] };

function hueSaturation(adj) {
  const hsl = [0, 0, 0];
  if (adj.colorize) {
    const { hue = 0, saturation = 25, lightness = 0 } = adj.colorization ?? {};
    return perPixel((out, r, g, b) => {
      toHsl(r, g, b, hsl);
      fromHsl((((hue % 360) + 360) % 360) / 360, saturation / 100, lighten(hsl[2], lightness / 100), out);
    });
  }
  const master = adj.master ?? { hue: 0, saturation: 0, lightness: 0 };
  const ranges = Object.keys(RANGES).filter(k => adj[k] && (adj[k].hue || adj[k].saturation || adj[k].lightness)).map(k => {
    const { a, b, c, d, hue, saturation, lightness } = adj[k];
    const [p, q, r, s] = (a ?? b ?? c ?? d) === undefined ? RANGES[k] : [a, b, c, d];
    const turn = v => ((((v - p) / 360) % 1) + 1) % 1;
    return { start: p / 360, up: turn(q), down: turn(r), end: turn(s), hue: hue / 360, saturation: saturation / 100, lightness: lightness / 100 };
  });
  return perPixel((out, r, g, b) => {
    const bright = master.lightness / 100;
    toHsl(lighten(r, bright), lighten(g, bright), lighten(b, bright), hsl);
    let [h, s, l] = hsl;
    let turn = master.hue / 360;
    let extra = 0;
    let light = 0;
    for (const range of ranges) {
      const at = (h - range.start + 2) % 1;
      const w = at < range.up ? at / range.up : at <= range.down ? 1 : at < range.end ? (range.end - at) / (range.end - range.down) : 0;
      if (!w) continue;
      turn += range.hue * w;
      light = Math.max(-1, Math.min(1, light + range.lightness * w));
      const more = range.saturation * (range.saturation > 0 ? 1 - (1 - w) ** (1.5 / (1.05 - range.saturation ** 4)) : w);
      extra = addSaturation(extra, more);
    }
    if (light) {
      // Range lightness works on value and saturation rather than on lightness.
      let v = l + s * Math.min(l, 1 - l);
      let sv = v > 1e-9 ? 2 * (1 - l / v) : 0;
      if (light < 0) {
        const inv = 1 / (sv + 0.001);
        v *= 1 + light * sv;
        sv = clamp(1 + (inv - 1) / (-light - inv + 0.001));
      } else sv *= 1 - light;
      l = v * (1 - sv / 2);
      const room = Math.min(l, 1 - l);
      s = room > 1e-9 ? (v - l) / room : 0;
    }
    fromHsl((h + turn + 4) % 1, saturate(saturate(s, master.saturation / 100), extra), l, out);
  });
}

function blackAndWhite(adj) {
  const weights = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'].map((k, i) => (adj[k] ?? [40, 60, 40, 60, 20, 80][i]) / 100);
  const tint = adj.useTint && toRgb(adj.tintColor).map(v => v / 255);
  return perPixel((out, r, g, b) => {
    const top = Math.max(r, g, b);
    const low = Math.min(r, g, b);
    const span = top - low;
    const hue = span ? (top === r ? ((g - b) / span + 6) % 6 : top === g ? (b - r) / span + 2 : (r - g) / span + 4) : 0;
    const i = Math.floor(hue) % 6;
    const f = hue - Math.floor(hue);
    const gray = clamp(low + span * (weights[i] * (1 - f) + weights[(i + 1) % 6] * f));
    if (tint) setLuma(out, ...tint, gray);
    else out[0] = out[1] = out[2] = gray;
  });
}

function vibrance({ vibrance: v = 0, saturation: s = 0 }) {
  const strength = v / 100;
  const overall = s / 100;
  return perPixel((out, r, g, b) => {
    const max = Math.max(r, g, b);
    const sat = max > 0 ? (max - Math.min(r, g, b)) / max : 0;
    const l = luma(r, g, b);
    // Vibrance favours muted colours; saturation treats all colours alike.
    const k = (1 + strength * (strength > 0 ? (1 - sat) : 0.6 + 0.4 * (1 - sat))) * (1 + overall);
    setLuma(out, l + (r - l) * k, l + (g - l) * k, l + (b - l) * k, l);
  });
}

function colorBalance({ shadows, midtones, highlights, preserveLuminosity = true }) {
  const names = ['cyanRed', 'magentaGreen', 'yellowBlue'];
  const tables = names.map(n => {
    const lo = (shadows?.[n] ?? 0) / 100;
    const mid = (midtones?.[n] ?? 0) / 100;
    const hi = (highlights?.[n] ?? 0) / 100;
    return Float32Array.from({ length: 256 }, (_, i) => {
      const v = i / 255;
      const low = clamp((v - 0.333) / -0.25 + 0.5) * 0.7;
      const high = clamp((v + 0.333 - 1) / 0.25 + 0.5) * 0.7;
      const middle = clamp((v - 0.333) / 0.25 + 0.5) * clamp((v + 0.333 - 1) / -0.25 + 0.5) * 0.7;
      return clamp(v + lo * low + mid * middle + hi * high);
    });
  });
  const hsl = [0, 0, 0];
  return perPixel((out, r, g, b) => {
    const nr = tables[0][Math.round(r * 255)];
    const ng = tables[1][Math.round(g * 255)];
    const nb = tables[2][Math.round(b * 255)];
    if (!preserveLuminosity) { out[0] = nr; out[1] = ng; out[2] = nb; return; }
    toHsl(nr, ng, nb, hsl);
    fromHsl(hsl[0], hsl[1], (Math.max(r, g, b) + Math.min(r, g, b)) / 2, out);
  });
}

/** A coloured filter in front of the lens takes away light, so this is worked out on linear values. */
function photoFilter({ color, density = 25, preserveLuminosity = true }) {
  const d = density > 1 ? density / 100 : density;
  const pass = toRgb(color).map(v => 1 - d + d * toLinear(v / 255));
  return perPixel((out, r, g, b) => {
    const m = [r, g, b].map((v, c) => toGamma(toLinear(v) * pass[c]));
    if (preserveLuminosity) setLuma(out, ...m, luma(r, g, b));
    else { out[0] = m[0]; out[1] = m[1]; out[2] = m[2]; }
  });
}

function channelMixer({ monochrome, red, green, blue, gray }) {
  const row = (m, i) => (m ? [m.red, m.green, m.blue, m.constant].map(v => (v ?? 0) / 100) : [0, 1, 2, 3].map(c => (c === i ? 1 : 0)));
  const rows = monochrome ? [gray, gray, gray].map(row) : [red, green, blue].map(row);
  return perPixel((out, r, g, b) => {
    for (let c = 0; c < 3; c++) out[c] = clamp(rows[c][0] * r + rows[c][1] * g + rows[c][2] * b + rows[c][3]);
  });
}

function gradientMap(adj) {
  const ramp = gradientRamp({ ...adj, type: adj.gradientType }, { reverse: adj.reverse, method: adj.method ?? 'classic' });
  return perPixel((out, r, g, b) => {
    const i = Math.round(clamp(luma(r, g, b)) * RAMP) * 4;
    out[0] = ramp[i]; out[1] = ramp[i + 1]; out[2] = ramp[i + 2];
  });
}

function selectiveColor(adj) {
  const relative = adj.mode !== 'absolute';
  const get = k => { const v = adj[k]; return v && (v.c || v.m || v.y || v.k) ? [v.c, v.m, v.y, v.k].map(x => x / 100) : null; };
  const set = Object.fromEntries(['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas', 'whites', 'neutrals', 'blacks'].map(k => [k, get(k)]));
  return perPixel((out, r, g, b) => {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const mid = r + g + b - max - min;
    const parts = [
      [r === max ? 'reds' : g === max ? 'greens' : 'blues', max - mid],
      [r === min ? 'cyans' : g === min ? 'magentas' : 'yellows', mid - min],
      ['whites', Math.max(0, min * 2 - 1)],
      ['blacks', Math.max(0, 1 - max * 2)],
      ['neutrals', 1 - (Math.abs(max - 0.5) + Math.abs(min - 0.5))],
    ];
    const v = [r, g, b];
    const delta = [0, 0, 0];
    for (const [name, weight] of parts) {
      const s = set[name];
      if (!s || weight <= 0) continue;
      for (let c = 0; c < 3; c++) {
        let change = (-1 - s[c]) * s[3] - s[c];
        if (relative) change *= 1 - v[c];
        delta[c] += Math.min(1 - v[c], Math.max(-v[c], change)) * weight;
      }
    }
    for (let c = 0; c < 3; c++) out[c] = clamp(v[c] + delta[c]);
  });
}

/** Adjustments whose exact formula isn't known; ours are close but not identical. */
export const isApproximate = adj => ['vibrance', 'color balance', 'photo filter'].includes(adj?.type);

/** (pixels: Uint8ClampedArray rgba) => void, changing colours in place, or null when we can't redraw this one. */
export function adjustment(adj, gray = false) {
  switch (adj?.type) {
    case 'brightness/contrast': return brightnessContrast(adj);
    case 'levels': return levels(adj, gray);
    case 'curves': return curves(adj, gray);
    case 'exposure': return exposure(adj, gray);
    case 'vibrance': return vibrance(adj);
    case 'hue/saturation': return hueSaturation(adj);
    case 'color balance': return colorBalance(adj);
    case 'black & white': return blackAndWhite(adj);
    case 'photo filter': return photoFilter(adj);
    case 'channel mixer': return channelMixer(adj);
    case 'gradient map': return gradientMap(adj);
    case 'selective color': return selectiveColor(adj);
    case 'invert': return applyTables(table(v => 1 - v));
    case 'posterize': {
      const n = Math.max(2, Math.min(255, adj.levels ?? 4));
      return applyTables(table(v => Math.floor((255 / 256) * v * n) / (n - 1)));
    }
    case 'threshold': {
      const level = adj.level ?? 128;
      return perPixel((out, r, g, b) => { out[0] = out[1] = out[2] = Math.round(luma(r, g, b) * 255) >= level ? 1 : 0; });
    }
    case 'color lookup': {
      if (!adj.profile && !adj.lut3DFileData) return () => {}; // no table chosen yet
      const look = (adj.profile && deviceLink(adj.profile)) || (adj.lut3DFileData && cubeLut(adj.lut3DFileData, adj));
      return look ? perPixel(look) : null;
    }
    default: return null;
  }
}
