// Reads the colour profile stored in a PSD and converts finished artwork to sRGB,
// the only colour space Telegram stickers are shown in.
import { toGamma, invert3, clamp } from './colour.js';

/** A `curv` or `para` element as a function on 0..1, plus its padded size in bytes. */
export function curveReader(view, at) {
  const kind = view.getUint32(at);
  if (kind === 0x63757276) { // curv
    const n = view.getUint32(at + 8);
    const size = (12 + 2 * n + 3) & ~3;
    if (n === 0) return { at: v => v, size };
    if (n === 1) { const g = view.getUint16(at + 12) / 256; return { at: v => v ** g, size }; }
    const values = Float32Array.from({ length: n }, (_, i) => view.getUint16(at + 12 + i * 2) / 65535);
    return {
      size,
      at: v => { const p = v * (n - 1); const i = Math.min(n - 2, Math.floor(p)); return values[i] + (p - i) * (values[i + 1] - values[i]); },
    };
  }
  if (kind === 0x70617261) { // para
    const type = view.getUint16(at + 8);
    const count = [1, 3, 4, 5, 7][type];
    const [g, a = 1, b = 0, c = 0, d = 0, e = 0, f = 0] = Array.from({ length: count }, (_, i) => view.getInt32(at + 12 + i * 4) / 65536);
    const fn = [
      v => v ** g,
      v => (v >= -b / a ? (a * v + b) ** g : 0),
      v => (v >= -b / a ? (a * v + b) ** g + c : c),
      v => (v >= d ? (a * v + b) ** g : c * v),
      v => (v >= d ? (a * v + b) ** g + e : c * v + f),
    ][type];
    return { at: v => clamp(fn(v)), size: 12 + 4 * count };
  }
  throw new Error('Unknown curve');
}

const SRGB = [[0.43606567, 0.38514709, 0.1430664], [0.2224884, 0.71687317, 0.06060791], [0.01391602, 0.09707642, 0.71409607]];

/**
 * (pixels rgba) => void, converting in place, or null when the profile is
 * missing, unreadable, or close enough to sRGB that nothing would change.
 */
export function toSrgb(profile) {
  if (!profile || profile.byteLength < 132) return null;
  try {
    const view = new DataView(profile.buffer, profile.byteOffset, profile.byteLength);
    const tags = {};
    const name = at => String.fromCharCode(...profile.subarray(at, at + 4));
    for (let i = 0; i < view.getUint32(128); i++) tags[name(132 + i * 12)] = view.getUint32(136 + i * 12);
    if (name(16) === 'GRAY' && tags.kTRC) {
      const curve = curveReader(view, tags.kTRC);
      const grey = Uint8Array.from({ length: 256 }, (_, i) => Math.round(255 * toGamma(clamp(curve.at(i / 255)))));
      if (grey.every((v, i) => Math.abs(v - i) <= 2)) return null;
      return px => { for (let i = 0; i < px.length; i += 4) { px[i] = grey[px[i]]; px[i + 1] = grey[px[i + 1]]; px[i + 2] = grey[px[i + 2]]; } };
    }
    if (name(16) !== 'RGB ' || !tags.rXYZ || !tags.rTRC) return null;
    const column = t => [0, 1, 2].map(i => view.getInt32(tags[t] + 8 + i * 4) / 65536);
    const [r, g, b] = ['rXYZ', 'gXYZ', 'bXYZ'].map(column);
    const toXyz = [0, 1, 2].map(i => [r[i], g[i], b[i]]);
    const back = invert3(SRGB);
    const m = back.map(row => [0, 1, 2].map(c => row[0] * toXyz[0][c] + row[1] * toXyz[1][c] + row[2] * toXyz[2][c]));
    const linear = ['rTRC', 'gTRC', 'bTRC'].map(t => {
      const curve = curveReader(view, tags[t]);
      return Float32Array.from({ length: 256 }, (_, i) => curve.at(i / 255));
    });
    const encode = Uint8Array.from({ length: 4096 + 1 }, (_, i) => Math.round(255 * toGamma((i / 4096) ** 2)));
    const gamma = v => encode[Math.round(Math.sqrt(clamp(v)) * 4096)];
    const convert = px => {
      for (let i = 0; i < px.length; i += 4) {
        if (!px[i + 3]) continue;
        const x = linear[0][px[i]];
        const y = linear[1][px[i + 1]];
        const z = linear[2][px[i + 2]];
        px[i] = gamma(m[0][0] * x + m[0][1] * y + m[0][2] * z);
        px[i + 1] = gamma(m[1][0] * x + m[1][1] * y + m[1][2] * z);
        px[i + 2] = gamma(m[2][0] * x + m[2][1] * y + m[2][2] * z);
      }
    };
    const probe = new Uint8ClampedArray([[255, 0, 0], [0, 255, 0], [0, 0, 255], [128, 128, 128], [200, 120, 60], [40, 90, 160]].flatMap(c => [...c, 255]));
    const before = probe.slice();
    convert(probe);
    return probe.some((v, i) => Math.abs(v - before[i]) > 2) ? convert : null;
  } catch { return null; }
}
