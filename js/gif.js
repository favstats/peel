// Writes looping GIFs with a see-through background, for Discord and Slack emoji and for sharing anywhere.
import { FPS, steps, TOO_DETAILED } from './steps.js';

const bin = (d, p) => ((d[p] >> 3) << 10) | ((d[p + 1] >> 3) << 5) | (d[p + 2] >> 3);

/** Picks up to `most` colours that suit all the pictures (median cut), and says which one each colour maps to. */
export function choosePalette(pictures, most) {
  const sums = new Float64Array(32768 * 4);
  for (const d of pictures) {
    for (let p = 0; p < d.length; p += 4) {
      if (d[p + 3] < 128) continue;
      const b = bin(d, p) * 4;
      sums[b] += d[p]; sums[b + 1] += d[p + 1]; sums[b + 2] += d[p + 2]; sums[b + 3]++;
    }
  }
  const colours = [];
  for (let b = 0; b < 32768; b++) {
    const n = sums[b * 4 + 3];
    if (n) colours.push({ b, n, c: [sums[b * 4] / n, sums[b * 4 + 1] / n, sums[b * 4 + 2] / n] });
  }
  if (!colours.length) return { palette: [[0, 0, 0]], lookup: new Uint8Array(32768) };
  const measure = list => {
    let axis = 0;
    let widest = -1;
    for (let k = 0; k < 3; k++) {
      let low = 255, high = 0;
      for (const { c } of list) { if (c[k] < low) low = c[k]; if (c[k] > high) high = c[k]; }
      if (high - low > widest) { widest = high - low; axis = k; }
    }
    const total = list.reduce((s, x) => s + x.n, 0);
    return { list, axis, total, worth: list.length > 1 ? widest * Math.sqrt(total) : -1 };
  };
  const boxes = [measure(colours)];
  while (boxes.length < most) {
    const at = boxes.reduce((best, box, i) => (box.worth > boxes[best].worth ? i : best), 0);
    const { list, axis, total, worth } = boxes[at];
    if (worth <= 0) break;
    list.sort((a, b) => a.c[axis] - b.c[axis]);
    let cut = 0;
    for (let seen = 0; cut < list.length - 1 && (cut === 0 || seen + list[cut].n / 2 < total / 2); cut++) seen += list[cut].n;
    boxes.splice(at, 1, measure(list.slice(0, cut)), measure(list.slice(cut)));
  }
  const palette = boxes.map(({ list, total }) => [0, 1, 2].map(k => Math.round(list.reduce((s, x) => s + x.c[k] * x.n, 0) / total)));
  const lookup = new Uint8Array(32768);
  for (const { b, c } of colours) {
    let best = 0;
    let near = Infinity;
    palette.forEach((q, i) => {
      const away = 2 * (q[0] - c[0]) ** 2 + 4 * (q[1] - c[1]) ** 2 + 3 * (q[2] - c[2]) ** 2;
      if (away < near) { near = away; best = i; }
    });
    lookup[b] = best;
  }
  return { palette, lookup };
}

/** GIF's own flavour of LZW compression. */
export function lzw(pixels, bits) {
  const out = [];
  const clear = 1 << bits;
  let size = bits + 1;
  let next = clear + 2;
  let table = new Map();
  let held = 0;
  let count = 0;
  const put = code => {
    held |= code << count;
    count += size;
    while (count >= 8) { out.push(held & 255); held >>>= 8; count -= 8; }
  };
  put(clear);
  let run = pixels[0];
  for (let i = 1; i < pixels.length; i++) {
    const key = run * 256 + pixels[i];
    const known = table.get(key);
    if (known !== undefined) { run = known; continue; }
    put(run);
    if (next === 4096) { put(clear); table = new Map(); size = bits + 1; next = clear + 2; }
    else {
      if (next === 1 << size) size++;
      table.set(key, next++);
    }
    run = pixels[i];
  }
  put(run);
  put(clear + 1);
  if (count) out.push(held & 255);
  return out;
}

/** @param shots  [{ data: RGBA, from, to }] with times in ticks */
export function writeGif(width, height, shots, most) {
  const { palette, lookup } = choosePalette(shots.map(s => s.data), most);
  const clear = palette.length; // the index that means see-through
  const bits = Math.max(2, Math.ceil(Math.log2(clear + 1)));
  const out = [];
  const short = n => out.push(n & 255, n >> 8);
  const text = s => { for (const c of s) out.push(c.charCodeAt(0)); };
  text('GIF89a');
  short(width); short(height);
  out.push(0x80 | 0x70 | (bits - 1), clear, 0);
  for (let i = 0; i < 1 << bits; i++) out.push(...(palette[i] ?? [0, 0, 0]));
  out.push(0x21, 0xff, 11); text('NETSCAPE2.0'); out.push(3, 1, 0, 0, 0); // loop forever
  const hundredths = tick => Math.round((tick * 100) / FPS);
  for (const { data, from, to } of shots) {
    let left = width, top = height, right = 0, bottom = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] < 128) continue;
        if (x < left) left = x;
        if (x >= right) right = x + 1;
        if (y < top) top = y;
        bottom = y + 1;
      }
    }
    if (!right) { left = top = 0; right = bottom = 1; }
    const w = right - left;
    const h = bottom - top;
    const pixels = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = ((y + top) * width + x + left) * 4;
        pixels[y * w + x] = data[p + 3] < 128 ? clear : lookup[bin(data, p)];
      }
    }
    out.push(0x21, 0xf9, 4, (2 << 2) | 1); // wipe each picture before drawing the next
    short(hundredths(to) - hundredths(from));
    out.push(clear, 0, 0x2c);
    short(left); short(top); short(w); short(h);
    out.push(0, bits);
    const packed = lzw(pixels, bits);
    for (let i = 0; i < packed.length; i += 255) {
      const block = packed.slice(i, i + 255);
      out.push(block.length);
      for (const b of block) out.push(b);
    }
    out.push(0);
  }
  out.push(0x3b);
  return new Uint8Array(out);
}

/** What to give up, in order, when it won't fit. */
const COMPROMISES = [[1, 255], [2, 255], [3, 255], [3, 96], [4, 64], [5, 32], [6, 16]];

export function gif({ width, height, frames }, max, most = Infinity) {
  const pixels = new Map();
  const dataOf = canvas => {
    if (!pixels.has(canvas)) pixels.set(canvas, canvas.getContext('2d').getImageData(0, 0, width, height).data);
    return pixels.get(canvas);
  };
  for (const [every, colours] of COMPROMISES) {
    const shots = steps(frames, every);
    if (shots.length > most) continue;
    const file = writeGif(width, height, shots.map(({ canvas, from, to }) => ({ data: dataOf(canvas), from, to })), colours);
    if (file.length <= max) return { blob: new Blob([file], { type: 'image/gif' }), ext: 'gif' };
  }
  throw TOO_DETAILED(max);
}
