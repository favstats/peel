import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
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
