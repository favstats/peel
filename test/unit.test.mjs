import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fitSticker, hexToRgb } from '../js/sticker.js';
import { alphaBounds, distanceField } from '../js/raster.js';
import { zip, crc32 } from '../js/zip.js';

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

test('distanceField measures straight-line distance', () => {
  const d = new Uint8ClampedArray(11 * 11 * 4);
  d[(5 * 11 + 5) * 4 + 3] = 255;
  const f = distanceField(d, 11, 11);
  assert.equal(f[5 * 11 + 5], 0);
  assert.equal(f[5 * 11 + 9], 4);
  assert.ok(Math.abs(f[1 * 11 + 2] - 5) < 1e-9);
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
