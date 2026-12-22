import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fitSticker, hexToRgb } from '../js/sticker.js';
import { alphaBounds, distanceField } from '../js/raster.js';
import { zip, crc32 } from '../js/zip.js';
import { findSpecks } from '../js/specks.js';
import { timing, speedOf, MOVES, MAX_TICKS } from '../js/motion.js';
import { webm } from '../js/webm.js';
import { bleed, toPlanes } from '../js/video.js';
import { toSrgb } from '../js/icc.js';
import { gif, writeGif, lzw } from '../js/gif.js';
import { animate, codeLengths } from '../js/webp.js';
import { findBackdrop, eraseBackdrop } from '../js/backdrop.js';
import { steps } from '../js/steps.js';
import { TARGETS } from '../js/targets.js';
import { arrange, numbered } from '../js/order.js';
import { EXTRAS } from '../js/party.js';
import { ITEMS, THEMES } from '../js/accessories.js';
import { trace, edges, both, shift } from '../js/shapes.js';
import { wrap } from '../js/lettering.js';
import { bend, drape } from '../js/bend.js';
import { makeGrid, shapeOf, cellAt, goesRound, displace } from '../js/shape.js';
import { PART_MOVES, ITEM_MOVES, isLocal, alongPath, tidyPath, momentOf } from '../js/puppet.js';

test('one side is always exactly 512 and the other never exceeds it', () => {
  for (const [w, h] of [[1000, 1000], [3000, 200], [200, 3000], [5, 4000], [4000, 5], [511, 512], [37, 41], [1, 1]]) {
    for (const outline of [0, 1, 8, 24]) for (const shadow of [false, true]) {
      const f = fitSticker(w, h, { outline, shadow });
      assert.equal(Math.max(f.width, f.height), 512, `${w}x${h} ${outline} ${shadow}`);
      assert.ok(Math.min(f.width, f.height) >= 1 && f.w >= 1 && f.h >= 1);
      assert.ok(f.x + f.w <= f.width && f.y + f.h <= f.height, 'artwork stays inside');
    }
  }
});

test('artwork keeps its proportions', () => {
  const f = fitSticker(800, 400, { outline: 8, shadow: true });
  assert.ok(Math.abs(f.w / f.h - 2) < 0.02);
});

test('alphaBounds finds the drawn area', () => {
  const d = new Uint8ClampedArray(10 * 8 * 4);
  d[(2 * 10 + 3) * 4 + 3] = 255;
  d[(5 * 10 + 7) * 4 + 3] = 255;
  assert.deepEqual(alphaBounds(d, 10, 8), { left: 3, top: 2, right: 8, bottom: 6 });
  assert.equal(alphaBounds(new Uint8ClampedArray(16), 2, 2), null);
});

test('distanceField measures straight-line distance to the edge', () => {
  const alpha = new Float32Array(11 * 11);
  alpha[5 * 11 + 5] = 1;
  const f = distanceField(alpha, 11, 11);
  assert.equal(f[5 * 11 + 9], 3.5); // four pixels along, minus half a pixel to the edge
  assert.ok(Math.abs(f[1 * 11 + 2] - 4.5) < 1e-9);
  alpha[5 * 11 + 5] = 0.5; // half covered, so its edge runs through the middle
  assert.equal(distanceField(alpha, 11, 11)[5 * 11 + 9], 4);
});

test('one side is exactly 512 and both are even for video', () => {
  for (const [w, h] of [[1000, 333], [77, 1000], [5, 4000], [513, 511]]) {
    const f = fitSticker(w, h, { outline: 3, shadow: true, even: true });
    assert.equal(Math.max(f.width, f.height), 512);
    assert.equal((f.width | f.height) & 1, 0);
  }
});

test('hex colours', () => assert.deepEqual(hexToRgb('#ff8001'), [255, 128, 1]));

test('zip opens with a standard unzip', async () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const dir = mkdtempSync(join(tmpdir(), 'peel-'));
  const files = [{ name: 'a.png', bytes: new Uint8Array([1, 2, 3]) }, { name: 'grüße.png', bytes: new Uint8Array(5000).fill(7) }];
  writeFileSync(join(dir, 'x.zip'), new Uint8Array(await zip(files).arrayBuffer()));
  assert.match(execFileSync('unzip', ['-t', join(dir, 'x.zip')]).toString(), /No errors detected/);
  execFileSync('unzip', ['-q', join(dir, 'x.zip'), 'a.png', '-d', dir]);
  assert.deepEqual([...readFileSync(join(dir, 'a.png'))], [1, 2, 3]);
});

// A 400 x 400 sheet with filled boxes [left, top, width, height].
function sheet(...boxes) {
  const a = new Uint8Array(400 * 400);
  for (const [x, y, w, h] of boxes) for (let j = y; j < y + h; j++) a.fill(255, j * 400 + x, j * 400 + x + w);
  return findSpecks(i => a[i], 400, 400);
}
const ART = [100, 100, 200, 200];

test('finds lone stray pixels', () => {
  assert.deepEqual(sheet(ART, [20, 30, 1, 1]), [{ left: 20, top: 30, right: 21, bottom: 31 }]);
  assert.equal(sheet(ART, [20, 30, 1, 1], [390, 390, 2, 2]).length, 2);
});

test('leaves real drawing alone', () => {
  assert.deepEqual(sheet(ART), []);
  assert.deepEqual(sheet(ART, [20, 30, 20, 20]), [], 'a separate shape');
  assert.deepEqual(sheet(ART, [301, 150, 1, 1]), [], 'texture at the edge of the artwork');
  assert.deepEqual(sheet([10, 10, 2, 2], [50, 50, 2, 2], [90, 90, 2, 2]), [], 'artwork made only of dots');
  assert.deepEqual(sheet(), []);
});

test('the same speck gets the same answer beside large and small artwork, at any detail', () => {
  for (const side of [900, 2400, 5000]) for (const speck of [1, 3, 5, 8]) for (const unit of [1, 2, 4]) for (const art of [side * 0.6, side * 0.16]) {
    const n = Math.ceil(side / unit);
    const [a, b] = [Math.round(n * 0.3), Math.round(n * 0.3 + art / unit)];
    const mark = Math.max(1, Math.ceil(speck / unit));
    const at = i => { const x = i % n; const y = Math.floor(i / n); return (x >= a && x < b && y >= a && y < b) || (x >= 5 && x < 5 + mark && y >= 5 && y < 5 + mark) ? 255 : 0; };
    assert.equal(findSpecks(at, n, n, { side, unit }).length, 1, `file ${side}, speck ${speck}, shrunk ${unit}, artwork ${art}`);
  }
});

test('diagonal neighbours count as one piece', () => {
  const line = Array.from({ length: 60 }, (_, i) => [20 + i, 300 + i, 1, 1]);
  assert.deepEqual(sheet(ART, ...line), []);
});

test('timing keeps proportions and never passes 3 seconds', () => {
  assert.deepEqual(timing([0.1, 0.2]), [0, 0, 0, 1, 1, 1, 1, 1, 1]);
  assert.equal(timing([5, 5]).length, MAX_TICKS);
  assert.ok(MAX_TICKS / 30 < 3);
  const many = timing(Array(40).fill(0.01));
  assert.equal(many.length, 40);
  assert.deepEqual([...new Set(many)].length, 40);
  assert.equal(timing([1, 1], speedOf(2)).length, 30);
});

test('ready-made movements loop without a jump', () => {
  for (const [name, move] of Object.entries(MOVES)) {
    const a = move.at(0);
    const b = move.at(1);
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const gap = Math.abs((a[key] ?? 0) - (b[key] ?? 0)) % (Math.PI * 2);
      assert.ok(Math.min(gap, Math.PI * 2 - gap) < 1e-9, `${name} ${key}`);
    }
  }
});

test('webm has the alpha flag and one block per frame', () => {
  const part = new Uint8Array(200);
  const file = webm({ width: 512, height: 300, fps: 30, duration: 100, frames: [0, 33, 67].map((time, i) => ({ time, key: !i, colour: part, alpha: part })) });
  const hex = Buffer.from(file).toString('hex');
  assert.ok(hex.startsWith('1a45dfa3'));
  assert.ok(hex.includes('53c08101'), 'AlphaMode');
  assert.equal(hex.split('75a1').length - 1, 3);
});

test('colour planes keep grey neutral, and hidden pixels borrow a visible colour', () => {
  const px = new Uint8ClampedArray(4 * 4 * 4);
  px.set([200, 200, 200, 255], (1 * 4 + 1) * 4);
  bleed(px, 4, 4);
  for (let i = 0; i < 16; i++) assert.deepEqual([...px.subarray(i * 4, i * 4 + 3)], [200, 200, 200]);
  const { colour, alpha } = toPlanes(px, 4, 4);
  assert.deepEqual([colour[0], colour[16], colour[20]], [188, 128, 128]);
  assert.deepEqual([alpha[0], alpha[5], alpha[16]], [0, 255, 128]);
});

// The smallest profile that describes an RGB space: three primaries and one gamma.
function profile(primaries, gamma) {
  const b = Buffer.alloc(132 + 6 * 12 + 3 * 20 + 16);
  b.write('RGB ', 16);
  b.writeUInt32BE(6, 128);
  const at = 132 + 72;
  ['rXYZ', 'gXYZ', 'bXYZ'].forEach((tag, i) => {
    b.write(tag, 132 + i * 12); b.writeUInt32BE(at + i * 20, 136 + i * 12);
    primaries[i].forEach((v, k) => b.writeInt32BE(Math.round(v * 65536), at + i * 20 + 8 + k * 4));
  });
  ['rTRC', 'gTRC', 'bTRC'].forEach((tag, i) => { b.write(tag, 168 + i * 12); b.writeUInt32BE(at + 60, 172 + i * 12); });
  b.write('curv', at + 60); b.writeUInt32BE(1, at + 68); b.writeUInt16BE(Math.round(gamma * 256), at + 72);
  return new Uint8Array(b);
}

test('Adobe RGB is converted to sRGB', () => {
  const convert = toSrgb(profile([[0.60974, 0.31111, 0.01947], [0.20528, 0.62567, 0.06087], [0.14919, 0.06322, 0.74457]], 2.2));
  const px = new Uint8ClampedArray([200, 100, 50, 255, 128, 128, 128, 255, 9, 9, 9, 0]);
  convert(px);
  assert.ok(Math.abs(px[0] - 228) <= 2 && Math.abs(px[1] - 100) <= 2 && Math.abs(px[2] - 43) <= 3, `${px.slice(0, 3)}`);
  assert.ok(px.slice(4, 7).every(v => Math.abs(v - 128) <= 1), 'grey stays grey');
  assert.deepEqual([...px.slice(8, 11)], [9, 9, 9]);
  assert.equal(toSrgb(undefined), null);
  assert.equal(toSrgb(new Uint8Array(500)), null);
});

test('GIF pictures survive a round trip, see-through parts included', () => {
  const w = 40;
  const h = 30;
  const shot = shift => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 5; y < 25; y++) for (let x = 5 + shift; x < 25 + shift; x++) data.set([x < 15 ? 255 : 0, 128, y * 10, 255], (y * w + x) * 4);
    return data;
  };
  const file = writeGif(w, h, [{ data: shot(0), from: 0, to: 3 }, { data: shot(9), from: 3, to: 6 }], 255);
  assert.equal(String.fromCharCode(...file.subarray(0, 6)), 'GIF89a');
  const clear = file[11];
  let at = 13 + 3 * 2 ** ((file[10] & 7) + 1) + 19;
  const found = [];
  while (file[at] === 0x21) {
    const delay = file[at + 4] | (file[at + 5] << 8);
    const [left, top, gw, gh] = [9, 11, 13, 15].map(k => file[at + k] | (file[at + k + 1] << 8));
    const bits = file[at + 18];
    at += 19;
    const packed = [];
    while (file[at]) { packed.push(...file.subarray(at + 1, at + 1 + file[at])); at += file[at] + 1; }
    at++;
    found.push({ delay, left, top, gw, gh, pixels: unlzw(packed, bits) });
  }
  assert.equal(file[at], 0x3b);
  assert.deepEqual(found.map(f => [f.delay, f.left, f.top, f.gw, f.gh, f.pixels.length]), [[10, 5, 5, 20, 20, 400], [10, 14, 5, 20, 20, 400]]);
  assert.ok(found.every(f => !f.pixels.includes(clear)));
});

test('GIF compression copes with noise that fills its table', () => {
  let seed = 7;
  const noise = Uint8Array.from({ length: 60000 }, () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 16 & 255);
  assert.deepEqual(unlzw(lzw(noise, 8), 8), [...noise]);
});

function unlzw(bytes, bits) {
  const [clear, end] = [1 << bits, (1 << bits) + 1];
  let [size, table, last, held, count] = [bits + 1, null, null, 0, 0];
  const out = [];
  for (const b of bytes) {
    held |= b << count;
    count += 8;
    while (count >= size) {
      const code = held & ((1 << size) - 1);
      held >>>= size;
      count -= size;
      if (code === end) return out;
      if (code === clear) { table = Array.from({ length: clear + 2 }, (_, i) => [i]); size = bits + 1; last = null; continue; }
      const run = table[code] ?? [...last, last[0]];
      for (const v of run) out.push(v);
      if (last && table.length < 4096) table.push([...last, run[0]]);
      if (table.length === 1 << size && size < 12) size++;
      last = run;
    }
  }
  return out;
}

test('code lengths stay within their limit and use every code', () => {
  const counts = Array.from({ length: 40 }, (_, i) => Math.round(1.6 ** i)); // steep enough to need the limit
  const lengths = codeLengths(counts, 15);
  assert.ok(Math.max(...lengths) <= 15);
  assert.equal(lengths.reduce((s, l) => s + 2 ** -l, 0), 1);
});

test('animated WebP has the sizes and times it was given', () => {
  const file = animate(512, 512, [{ chunks: new Uint8Array(10), ms: 40 }, { chunks: new Uint8Array(4), ms: 60 }]);
  const view = new DataView(file.buffer);
  assert.equal(view.getUint32(4, true), file.length - 8);
  assert.equal(file[20], 0x12); // animated, with transparency
  const first = 30 + 14;
  assert.equal(String.fromCharCode(...file.subarray(first, first + 4)), 'ANMF');
  assert.equal(file[first + 8 + 12], 40);
});

test('a plain background is found and removed, and the same colour inside is kept', () => {
  const [w, h] = [40, 40];
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const at = (x, y) => (y * w + x) * 4;
  for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) data.set([200, 40, 40, 255], at(x, y));
  for (let y = 17; y < 23; y++) for (let x = 17; x < 23; x++) data.set([255, 255, 255, 255], at(x, y));
  const colour = findBackdrop(data, w, h);
  assert.deepEqual(colour, [255, 255, 255]);
  eraseBackdrop(data, w, h, colour);
  assert.equal(data[at(2, 2) + 3], 0);
  assert.equal(data[at(20, 20) + 3], 255);
  assert.equal(data[at(12, 12) + 3], 255);
  for (let i = 0; i < w * h; i++) data.set([i % 251, (i * 7) % 253, (i * 13) % 241, 255], i * 4);
  assert.equal(findBackdrop(data, w, h), null);
});

test('fewer pictures still cover the whole time', () => {
  const [a, b] = [{}, {}];
  assert.deepEqual(steps([{ canvas: a, hold: 5 }, { canvas: b, hold: 2 }], 3), [{ canvas: a, from: 0, to: 6 }, { canvas: b, from: 6, to: 7 }]);
});

test('GIFs keep to the most pictures allowed', () => {
  const canvas = () => ({ getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray(64).fill(200) }) }) });
  const { blob } = gif({ width: 4, height: 4, frames: Array.from({ length: 89 }, () => ({ canvas: canvas(), hold: 1 })) }, 1e6, 50);
  return blob.arrayBuffer().then(b => assert.equal([...new Uint8Array(b)].filter((v, i, a) => v === 0x21 && a[i + 1] === 0xf9).length, 45));
});

test('every movement and every target in the menus exists', () => {
  const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const values = id => [...page.match(new RegExp(`<select id="${id}">([^]*?)</select>`))[1].matchAll(/value="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(values('motion').filter(v => !['timeline', 'flipbook'].includes(v)).sort(), Object.keys(MOVES).sort());
  assert.deepEqual(values('target').sort(), Object.keys(TARGETS).sort());
  assert.deepEqual([...page.matchAll(/name="extra" value="(\w+)"/g)].map(m => m[1]).sort(), [...EXTRAS].sort());
});

test('every theme is complete, and every accessory is on a shelf and can be drawn', () => {
  assert.deepEqual(Object.values(THEMES).flatMap(t => t.items).sort(), Object.keys(ITEMS).sort());
  for (const { items, extras } of Object.values(THEMES)) {
    assert.equal(items.length, 6);
    for (const extra of extras.flat()) assert.ok(EXTRAS.includes(extra), extra);
  }
  for (const [id, { name, parts }] of Object.entries(ITEMS)) {
    assert.ok(name, id);
    const all = parts.flatMap(part => [part, ...(part.marks ?? [])]);
    for (const { c, d } of all) {
      assert.match(c, /^#[0-9a-f]{6}$/, id);
      assert.ok(!/NaN|undefined/.test(d) && trace(d).every(run => run.points.length > 1 && run.points.flat().every(Number.isFinite)), `${id}: ${d}`);
    }
    const box = edges(parts);
    assert.ok(box.right - box.left < 2.4 && box.bottom - box.top < 1.6, `${id} has a sensible size`);
  }
});

test('paths can be written tightly, mirrored and moved', () => {
  assert.deepEqual(trace('M.5-.25L1 0Z'), [{ points: [[0.5, -0.25], [1, 0]], closed: true }]);
  assert.deepEqual(trace(both('M.5-.25L1 0'))[1].points, [[-0.5, -0.25], [-1, 0]]);
  assert.deepEqual(trace(shift('M1 0L2 0', { x: 1, y: 1, scale: 2 }))[0].points, [[3, 1], [5, 1]]);
});

test('words are spread evenly over a few lines', () => {
  const widthOf = text => text.length * 0.6;
  assert.deepEqual(wrap('LOL', widthOf), ['LOL']);
  assert.deepEqual(wrap('happy birthday', widthOf), ['happy', 'birthday']);
  assert.ok(wrap('one two three four five six seven', widthOf).length <= 3);
  assert.equal(wrap('  a   b ', widthOf).join(' '), 'a b');
});

/** A drawing for tests: `colour(x, y)` gives [r, g, b], or null for nothing there. 100 units on each side. */
const drawing = colour => makeGrid(100, 100, (gw, gh, cell, pad) => {
  const data = new Uint8ClampedArray(gw * gh * 4);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    const c = colour((i - pad + 0.5) * cell, (j - pad + 0.5) * cell);
    if (c) data.set([...c, 255], (j * gw + i) * 4);
  }
  return data;
});
const [SKIN, GREEN, DARK] = [[240, 160, 90], [40, 160, 90], [50, 30, 20]];
const round = (x, y, cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 < r * r;
// A ball with a green ear on top, two eyes and a mouth.
const ball = () => drawing((x, y) => (round(x, y, 38, 50, 5) || round(x, y, 62, 50, 5) || round(x, y, 50, 70, 7) ? DARK : round(x, y, 50, 60, 35) ? SKIN : x > 45 && x < 55 && y > 4 && y < 30 ? GREEN : null));
const dab = (r, ...points) => ({ r, points });

test('painting most of something takes all of it, and nothing next to it', () => {
  const grid = ball();
  const ear = shapeOf(grid, [dab(0.035, 0.5, 0.07, 0.5, 0.24)]);
  assert.equal(ear.kind, 'attached');
  assert.ok(ear.mask[cellAt(grid, 46, 6)] && ear.mask[cellAt(grid, 54, 15)], 'up to the edges');
  assert.ok(!ear.mask[cellAt(grid, 50, 32)] && !ear.mask[cellAt(grid, 40, 30)], 'not the head');
  assert.ok(ear.tip.y < ear.pivot.y, 'it bends from below');
  const mouth = shapeOf(grid, [dab(0.06, 0.5, 0.7)]);
  assert.equal(mouth.kind, 'inside');
  assert.ok(mouth.mask[cellAt(grid, 56, 70)] && !mouth.mask[cellAt(grid, 50, 58)]);
  assert.equal(shapeOf(grid, [dab(0.05, 0.05, 0.05)]), null, 'there is nothing to move in thin air');
});

test('a line drawn round something means what is inside it', () => {
  const ring = Array.from({ length: 21 }, (_, i) => [0.38 + 0.12 * Math.cos((i / 20) * 6.1), 0.5 + 0.12 * Math.sin((i / 20) * 6.1)]).flat();
  assert.ok(goesRound({ r: 0.05, points: ring }));
  assert.ok(!goesRound({ r: 0.05, points: Array.from({ length: 21 }, (_, i) => [0.3 + 0.2 * Math.abs(Math.sin(i / 4)), 0.5]).flat() }), 'scribbling is not a ring');
  const grid = ball();
  assert.ok(shapeOf(grid, [{ r: 0.05, points: ring }]).mask[cellAt(grid, 38, 50)]);
});

test('an eye stays in one piece while the mouth next to it moves', () => {
  const grid = ball();
  const part = { id: 1, strokes: [dab(0.06, 0.5, 0.7)], how: 'swing', dx: 0.12, dy: 0 };
  const doing = momentOf([part], grid, () => 0.25);
  const out = [0, 0];
  const at = (x, y) => { displace(doing, grid, -1, x, y, out); return [...out]; };
  assert.ok(Math.abs(at(50, 70)[0] - 12) < 0.1, 'the mouth goes all the way');
  const [left, right, low] = [at(35, 50), at(41, 50), at(38, 54)];
  assert.ok(Math.abs(left[0] - right[0]) < 0.25 && Math.abs(left[0] - low[0]) < 0.25, `${left} ${right} ${low}`);
  assert.deepEqual(at(50, 28), [0, 0], 'far away nothing moves');
});

test('a part that is off, or that nobody dragged yet, stays put', () => {
  const grid = ball();
  const part = { id: 1, strokes: [dab(0.06, 0.5, 0.7)], how: 'swing', dx: 0.1, dy: 0 };
  assert.equal(momentOf([part], grid, () => 0.25).length, 1);
  assert.equal(momentOf([{ ...part, off: true }, { ...part, how: '' }], grid, () => 0.25).length, 0);
  assert.ok(isLocal({ parts: [part] }) && !isLocal({ parts: [{ ...part, off: true }], items: [{ how: '' }, { how: 'swing', off: true }] }));
});

test('a part goes the way it was dragged', () => {
  const near = (a, b) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.02, `${a} is close to ${b}`);
  const line = tidyPath(Array.from({ length: 20 }, (_, i) => [i / 100, 0]));
  assert.ok(line.straight && !line.round);
  const arc = tidyPath(Array.from({ length: 30 }, (_, i) => [0.1 * Math.sin(i / 10), 0.1 - 0.1 * Math.cos(i / 10)]));
  assert.ok(!arc.straight && !arc.round);
  near(alongPath(arc, 0), [0, 0]);
  near(alongPath(arc, 1), [0.1 * Math.sin(2.9), 0.1 - 0.1 * Math.cos(2.9)]);
  const loop = tidyPath(Array.from({ length: 40 }, (_, i) => [0.1 * Math.cos((i / 39) * 6.2) - 0.1, 0.1 * Math.sin((i / 39) * 6.2)]));
  assert.ok(loop.round && !loop.straight);
  near(alongPath(loop, 0), alongPath(loop, 1));
  near(alongPath(loop, 0.5), [-0.2, 0]);
  assert.ok(tidyPath([]).straight, 'a hand that never moved');
});

test('a picture laid down without bending stays the same', () => {
  const [width, height] = [24, 20];
  const data = Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 37) % 251));
  const to = { data: new Uint8ClampedArray(data.length), width, height };
  drape({ data, width, height }, [0, 0, 1], to, [0, 0, 1], { left: 0, top: 0, right: width, bottom: height }, (x, y, o) => { o[0] = 0; o[1] = 0; });
  for (let y = 1; y < height - 2; y++) for (let x = 1; x < width - 2; x++) for (let c = 0; c < 4; c++) assert.ok(Math.abs(to.data[(y * width + x) * 4 + c] - data[(y * width + x) * 4 + c]) <= 1, `${x}, ${y}`);
});

test('a picture that isn’t bent stays the same', () => {
  const [width, height] = [24, 20];
  const data = Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 37) % 251));
  const to = { data: new Uint8ClampedArray(data.length), width, height };
  bend({ data, width, height }, [0, 0, 1], to, [0, 0, 1], (x, y, p) => { p[0] = x; p[1] = y; });
  for (let y = 0; y < height - 1; y++) for (let x = 0; x < width - 1; x++) for (let c = 0; c < 4; c++) assert.equal(to.data[(y * width + x) * 4 + c], data[(y * width + x) * 4 + c]);
});

test('parts and accessories begin and end every round at rest', () => {
  for (const [name, { at, seconds, pulled }] of Object.entries(PART_MOVES)) {
    assert.ok(seconds > 0);
    for (const t of [0, 1]) for (const v of Object.values(at(t, {}))) assert.ok(Math.abs(v) < 1e-6, `${name} at ${t}`);
    if (pulled !== undefined) assert.ok(((m => m.pull ?? m.along)(at(pulled, {}))) > 0.99, `${name} carries on from where it was let go`);
  }
  for (const [name, { at }] of Object.entries(ITEM_MOVES)) {
    for (const where of ['head', 'back', undefined]) {
      const [a, b] = [at(0, { at: where }), at(0.99999, { at: where })];
      for (const key of Object.keys(a)) assert.ok(Math.abs(Math.sin(a[key] - (b[key] ?? 0))) < 0.01, `${name}: ${key}`);
    }
  }
});

test('stickers keep the chosen order, and new ones find a sensible place', () => {
  const put = (items, order) => arrange(items, x => x, order).join(' ');
  assert.equal(put(['1:0', '1:1', '2:null'], []), '1:0 1:1 2:null');
  assert.equal(put(['1:0', '1:1', '2:null'], ['2:null', '1:1', '1:0']), '2:null 1:1 1:0');
  assert.equal(put(['1:0', '1:1', '2:null', '3:null'], ['2:null', '1:1', '1:0']), '2:null 1:1 1:0 3:null'); // a new file goes last
  assert.equal(put(['1:null', '2:null'], ['2:null', '1:1', '1:0']), '2:null 1:null'); // a file that became one sticker stays put
});

test('numbered names sort in order', () => {
  assert.deepEqual(numbered(['b.png', 'a.png']), ['01 b.png', '02 a.png']);
  const many = numbered(Array(120).fill('x.png'));
  assert.deepEqual([...many].sort(), many);
});

test('the offline copy includes every file the page needs', () => {
  const root = new URL('../', import.meta.url);
  const listed = [...readFileSync(new URL('sw.js', root), 'utf8').match(/const FILES = \[([^]*?)\];/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  for (const file of listed) assert.ok(existsSync(new URL(file, root)), `${file} is missing`);
  for (const dir of ['js', 'css', 'img', 'fonts', 'vendor']) {
    for (const file of readdirSync(new URL(dir, root))) if (/\.(js|css|png|woff2)$/.test(file)) assert.ok(listed.includes(`${dir}/${file}`), `sw.js should list ${dir}/${file}`);
  }
  for (const icon of JSON.parse(readFileSync(new URL('manifest.webmanifest', root))).icons) assert.ok(listed.includes(icon.src));
});
