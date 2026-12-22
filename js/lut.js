// Colour Lookup layers: the ICC device-link profile Photoshop stores, or the original .cube / .3dl file.
import { clamp } from './colour.js';
import { curveReader } from './icc.js';

/** Tetrahedral interpolation in a grid of n[0] x n[1] x n[2] x 3 values, first channel slowest. */
function sampler(grid, [nr, ng, nb]) {
  const step = [ng * nb * 3, nb * 3, 3];
  const size = [nr, ng, nb];
  const base = [0, 0, 0];
  const frac = [0, 0, 0];
  return (out, r, g, b) => {
    const v = [r, g, b];
    let at = 0;
    for (let c = 0; c < 3; c++) {
      const p = clamp(v[c]) * (size[c] - 1);
      base[c] = Math.min(Math.floor(p), Math.max(0, size[c] - 2));
      frac[c] = p - base[c];
      at += base[c] * step[c];
    }
    const order = [0, 1, 2].sort((a, z) => frac[z] - frac[a]);
    let w = 1 - frac[order[0]];
    out[0] = grid[at] * w; out[1] = grid[at + 1] * w; out[2] = grid[at + 2] * w;
    for (let i = 0; i < 3; i++) {
      if (size[order[i]] > 1) at += step[order[i]];
      w = frac[order[i]] - (i < 2 ? frac[order[i + 1]] : 0);
      out[0] += grid[at] * w; out[1] += grid[at + 1] * w; out[2] += grid[at + 2] * w;
    }
  };
}

export function deviceLink(bytes) {
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const text = (at, n) => String.fromCharCode(...bytes.subarray(at, at + n));
    if (text(12, 12) !== 'linkRGB RGB ') return null;
    let tag = -1;
    for (let i = 0; i < view.getUint32(128); i++) if (text(132 + i * 12, 4) === 'A2B0') tag = view.getUint32(136 + i * 12);
    if (tag < 0 || text(tag, 4) !== 'mAB ' || bytes[tag + 8] !== 3 || bytes[tag + 9] !== 3) return null;
    const [b, matrix, m, clut, a] = [0, 1, 2, 3, 4].map(i => view.getUint32(tag + 12 + i * 4));
    const readCurves = offset => {
      if (!offset) return null;
      const list = [];
      let at = tag + offset;
      for (let i = 0; i < 3; i++) { const c = curveReader(view, at); list.push(c.at); at += c.size; }
      return list;
    };
    const [ca, cm, cb] = [a, m, b].map(readCurves);
    const mat = matrix ? Array.from({ length: 12 }, (_, i) => view.getInt32(tag + matrix + i * 4) / 65536) : null;
    let look = null;
    if (clut) {
      const at = tag + clut;
      const n = [bytes[at], bytes[at + 1], bytes[at + 2]];
      const wide = bytes[at + 16] === 2;
      const grid = Float32Array.from({ length: n[0] * n[1] * n[2] * 3 }, (_, i) => (wide ? view.getUint16(at + 20 + i * 2) / 65535 : bytes[at + 20 + i] / 255));
      look = sampler(grid, n);
    }
    const run = (out, list) => { if (list) for (let c = 0; c < 3; c++) out[c] = list[c](clamp(out[c])); };
    return (out, r, g, bl) => {
      out[0] = r; out[1] = g; out[2] = bl;
      run(out, ca);
      if (look) look(out, out[0], out[1], out[2]);
      run(out, cm);
      if (mat) {
        const [x, y, z] = out;
        for (let c = 0; c < 3; c++) out[c] = mat[c * 3] * x + mat[c * 3 + 1] * y + mat[c * 3 + 2] * z + mat[9 + c];
      }
      run(out, cb);
      for (let c = 0; c < 3; c++) out[c] = clamp(out[c]);
    };
  } catch { return null; }
}

/** A .cube or .3dl text file. */
export function cubeLut(bytes, { lutFormat }) {
  const rows = [];
  let size = 0;
  for (const line of new TextDecoder().decode(bytes).split(/\r?\n/)) {
    const named = line.match(/^\s*LUT_3D_SIZE\s+(\d+)/);
    if (named) size = +named[1];
    const values = line.trim().split(/\s+/).map(Number);
    if (values.length === 3 && values.every(Number.isFinite)) rows.push(values);
  }
  size ||= Math.round(Math.cbrt(rows.length));
  if (size < 2 || rows.length < size ** 3) return null;
  const cube = lutFormat !== '3dl';
  const top = cube ? 1 : 2 ** Math.ceil(Math.log2(Math.max(...rows.flat()))) - 1;
  const grid = new Float32Array(size ** 3 * 3);
  // .cube counts red fastest, .3dl counts blue fastest.
  for (let i = 0; i < size ** 3; i++) {
    const [x, y, z] = [Math.floor(i / size / size), Math.floor(i / size) % size, i % size];
    const at = cube ? (z * size + y) * size + x : i;
    for (let c = 0; c < 3; c++) grid[at * 3 + c] = rows[i][c] / top;
  }
  return sampler(grid, [size, size, size]);
}
