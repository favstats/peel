// Writes WebP, still and moving. Chrome and Firefox can encode a WebP picture themselves.
// Safari can't, but it can encode VP8 video, and a WebP picture is one VP8 frame plus a separate transparency layer.
import { makeCanvas } from './raster.js';
import { FPS, steps, TOO_DETAILED } from './steps.js';
import { encodeStream, toPlanes, bleed } from './video.js';

const VP8 = 'vp8';
let native;

async function writesWebp() {
  native ??= (await makeCanvas(1, 1).canvas.convertToBlob({ type: 'image/webp' })).type === 'image/webp';
  return native;
}

export async function canWebp() {
  if (await writesWebp()) return true;
  try { return (await VideoEncoder.isConfigSupported({ codec: VP8, width: 512, height: 512, bitrate: 1e6 })).supported; } catch { return false; }
}

// ---------- The transparency layer: WebP's lossless format, used for one channel ----------

class Bits {
  bytes = [];
  held = 0;
  count = 0;
  put(value, size) {
    for (let i = 0; i < size; i++) {
      this.held |= ((value >> i) & 1) << this.count;
      if (++this.count === 8) { this.bytes.push(this.held); this.held = this.count = 0; }
    }
  }
  done() { if (this.count) this.bytes.push(this.held); return this.bytes; }
}

/** Huffman code lengths no longer than `limit`. */
export function codeLengths(counts, limit) {
  for (let least = 1; ; least *= 2) {
    const nodes = [];
    counts.forEach((n, symbol) => { if (n) nodes.push({ n: Math.max(n, least), symbol }); });
    const lengths = new Uint8Array(counts.length);
    if (nodes.length < 2) { nodes.forEach(x => { lengths[x.symbol] = 1; }); return lengths; }
    while (nodes.length > 1) {
      nodes.sort((a, b) => b.n - a.n);
      const a = nodes.pop();
      const b = nodes.pop();
      nodes.push({ n: a.n + b.n, parts: [a, b] });
    }
    let deepest = 0;
    const walk = (node, depth) => {
      if (node.parts) node.parts.forEach(p => walk(p, depth + 1));
      else { lengths[node.symbol] = depth; deepest = Math.max(deepest, depth); }
    };
    walk(nodes[0], 0);
    if (deepest <= limit) return lengths;
  }
}

/** The codes themselves, first bit lowest. */
function codesOf(lengths) {
  const codes = new Uint32Array(lengths.length);
  let code = 0;
  for (let size = 1; size <= 15; size++) {
    lengths.forEach((l, symbol) => {
      if (l !== size) return;
      let flipped = 0;
      for (let i = 0; i < size; i++) flipped |= ((code >> i) & 1) << (size - 1 - i);
      codes[symbol] = flipped;
      code++;
    });
    code <<= 1;
  }
  return codes;
}

const ORDER = [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

/** Writes one code table and returns a function that writes symbols with it. */
function table(bits, counts) {
  const used = [];
  counts.forEach((n, symbol) => { if (n) used.push(symbol); });
  if (used.length < 2) { // a single symbol costs nothing to repeat
    bits.put(1, 1); bits.put(0, 1); bits.put(1, 1); bits.put(used[0] ?? 0, 8);
    return () => {};
  }
  const lengths = codeLengths(counts, 15);
  const runs = []; // [symbol, extra, extra bits]
  for (let i = 0; i < lengths.length;) {
    let same = 1;
    while (i + same < lengths.length && lengths[i + same] === lengths[i]) same++;
    if (lengths[i] === 0 && same >= 3) {
      const n = Math.min(same, 138);
      runs.push(n <= 10 ? [17, n - 3, 3] : [18, n - 11, 7]);
      i += n;
    } else { runs.push([lengths[i], 0, 0]); i++; }
  }
  const runCounts = new Array(19).fill(0);
  runs.forEach(([s]) => runCounts[s]++);
  const runLengths = codeLengths(runCounts, 7);
  const runCodes = codesOf(runLengths);
  bits.put(0, 1);
  bits.put(19 - 4, 4);
  ORDER.forEach(s => bits.put(runLengths[s], 3));
  bits.put(0, 1);
  runs.forEach(([s, extra, size]) => { bits.put(runCodes[s], runLengths[s]); bits.put(extra, size); });
  const codes = codesOf(lengths);
  return symbol => bits.put(codes[symbol], lengths[symbol]);
}

/** The ALPH chunk's contents. Repeats are looked for beside and above, which is where shapes repeat. */
export function packAlpha(alpha, w, h) {
  const back = [w, 1, w + 1, w - 1]; // in the order the format numbers them
  const ops = [];
  const greens = new Array(280).fill(0);
  const distances = new Array(40).fill(0);
  for (let i = 0; i < alpha.length;) {
    let best = 0;
    let which = 0;
    back.forEach((d, k) => {
      if (d > i || d < 1) return;
      let n = 0;
      while (n < 4096 && i + n < alpha.length && alpha[i + n] === alpha[i + n - d]) n++;
      if (n > best) { best = n; which = k; }
    });
    if (best < 3) { ops.push([alpha[i]]); greens[alpha[i]]++; i++; continue; }
    const v = best - 1;
    let symbol = v;
    let size = 0;
    if (v >= 4) {
      const high = 31 - Math.clz32(v);
      size = high - 1;
      symbol = 2 * high + ((v >> size) & 1);
    }
    ops.push([256 + symbol, v & ((1 << size) - 1), size, which]);
    greens[256 + symbol]++;
    distances[which]++;
    i += best;
  }
  const bits = new Bits();
  bits.put(0, 3); // no transforms, no colour cache, one set of tables
  const green = table(bits, greens);
  for (let i = 0; i < 3; i++) table(bits, [1]); // the other channels are empty
  const distance = table(bits, distances);
  for (const [symbol, extra, size, which] of ops) {
    green(symbol);
    if (symbol >= 256) { bits.put(extra, size); distance(which); }
  }
  return new Uint8Array([1, ...bits.done()]);
}

// ---------- The container ----------

const label = s => [...s].map(c => c.charCodeAt(0));
const little = (n, size) => Array.from({ length: size }, (_, i) => Math.floor(n / 256 ** i) & 255);

function join(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
const chunk = (name, body) => join([label(name), little(body.length, 4), body, body.length % 2 ? [0] : []]);
const riff = parts => { const body = join([label('WEBP'), ...parts]); return join([label('RIFF'), little(body.length, 4), body]); };
const header = (flags, w, h) => chunk('VP8X', [flags, 0, 0, 0, ...little(w - 1, 3), ...little(h - 1, 3)]);

/** The picture chunks of a WebP file: transparency and colour, or both in one. */
export function pictureChunks(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept = [];
  for (let at = 12; at + 8 <= bytes.length;) {
    const name = String.fromCharCode(...bytes.subarray(at, at + 4));
    const size = view.getUint32(at + 4, true);
    if (['ALPH', 'VP8 ', 'VP8L'].includes(name)) kept.push(chunk(name, bytes.subarray(at + 8, at + 8 + size)));
    at += 8 + size + (size % 2);
  }
  return join(kept);
}

/** @param shots  [{ chunks, ms }] */
export const animate = (w, h, shots) => riff([
  header(0x12, w, h),
  chunk('ANIM', [0, 0, 0, 0, 0, 0]), // loop forever
  ...shots.map(({ chunks, ms }) => chunk('ANMF', join([little(0, 6), little(w - 1, 3), little(h - 1, 3), little(ms, 3), [2], chunks]))),
]);

/** Fewer steps of transparency. Soft shadows are what makes that layer large, and nobody sees the difference. */
function calm(canvas, levels) {
  if (!levels) return canvas;
  const { width, height } = canvas;
  const image = canvas.getContext('2d').getImageData(0, 0, width, height);
  const step = 255 / levels;
  for (let i = 3; i < image.data.length; i += 4) image.data[i] = Math.round(Math.round(image.data[i] / step) * step);
  const ctx = makeCanvas(width, height, true);
  ctx.putImageData(image, 0, 0);
  return ctx.canvas;
}

/** Encodes pictures as WebP chunks. `quality` is 0..1. */
async function encodeAll(canvases, quality) {
  if (await writesWebp()) {
    const out = [];
    for (const canvas of canvases) out.push(pictureChunks(new Uint8Array(await (await canvas.convertToBlob({ type: 'image/webp', quality })).arrayBuffer())));
    return out;
  }
  const { width, height } = canvases[0];
  const planes = canvases.map(canvas => {
    const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
    const alpha = new Uint8Array(width * height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
    return { alpha, colour: toPlanes(bleed(data, width, height), width, height).colour };
  });
  const bytes = width * height * (0.03 + 0.25 * quality ** 3);
  const coded = await encodeStream(planes.map(p => p.colour), width, height, Math.round(bytes * 8 * FPS), { codec: VP8, allKeys: true });
  return coded.map(({ data }, i) => join([chunk('ALPH', packAlpha(planes[i].alpha, width, height)), chunk('VP8 ', data)]));
}

const file = bytes => ({ blob: new Blob([bytes], { type: 'image/webp' }), ext: 'webp' });

export async function webpStill(canvas, max) {
  const { width, height } = canvas;
  for (const [quality, levels] of [[0.95, 0], [0.88, 0], [0.8, 0], [0.7, 51], [0.55, 51], [0.4, 15], [0.2, 15]]) {
    const [chunks] = await encodeAll([calm(canvas, levels)], quality);
    const bytes = riff([header(0x10, width, height), chunks]);
    if (bytes.length <= max) return file(bytes);
  }
  throw new Error(`This sticker is too detailed to fit in ${Math.round(max / 1024)} KB.`);
}

/** Pictures per second against sharpness, best first. */
const COMPROMISES = [[1, 0.8, 0], [2, 0.8, 0], [2, 0.65, 51], [3, 0.65, 51], [3, 0.45, 15], [4, 0.3, 15], [6, 0.15, 15]];

export async function webpMoving({ width, height, frames }, max) {
  for (const [every, quality, levels] of COMPROMISES) {
    const shots = steps(frames, every);
    // A few pictures tell whether the rest is worth encoding.
    const taste = [0, 0.33, 0.66].map(at => shots[Math.floor(at * shots.length)].canvas);
    const sizes = (await encodeAll(taste.map(c => calm(c, levels)), quality)).map(c => c.length);
    if (((sizes[0] + sizes[1] + sizes[2]) / 3) * shots.length > max * 1.15) continue;
    const chunks = await encodeAll(shots.map(s => calm(s.canvas, levels)), quality);
    const ms = tick => Math.round((tick * 1000) / FPS);
    const bytes = animate(width, height, shots.map(({ from, to }, i) => ({ chunks: chunks[i], ms: ms(to) - ms(from) })));
    if (bytes.length <= max) return file(bytes);
  }
  throw TOO_DETAILED(max);
}
