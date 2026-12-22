// Turns finished pictures into the file an app asks for, within its size limit.
import { makeCanvas, halve } from './raster.js';
import { encodeVideo, canEncode } from './video.js';
import { canWebp, webpStill, webpMoving } from './webp.js';
import { gif } from './gif.js';

const size = bytes => `${Math.round(bytes / 1024)} KB`;

/** What this browser can save as a moving picture. */
export async function abilities() {
  const [webm, webp] = await Promise.all([canEncode(), canWebp()]);
  return { webm, webp, gif: true };
}

/** Stickers are drawn on a sheet of 512; smaller targets are scaled down from that. */
export function resize(canvas, longest) {
  const now = Math.max(canvas.width, canvas.height);
  if (now === longest) return canvas;
  const scale = longest / now;
  const ctx = makeCanvas(Math.round(canvas.width * scale), Math.round(canvas.height * scale), true);
  ctx.drawImage(halve(canvas, Math.max(0, Math.floor(Math.log2(1 / scale)))), 0, 0, ctx.canvas.width, ctx.canvas.height);
  return ctx.canvas;
}

export async function saveStill(sheet, { side, still }) {
  const canvas = resize(sheet, side);
  if (still.as === 'gif') return gif({ width: canvas.width, height: canvas.height, frames: [{ canvas, hold: 1 }] }, still.max);
  return still.as === 'webp' ? webpStill(canvas, still.max) : pngStill(canvas, still.max);
}

export async function saveMoving(made, { side, moving }) {
  const small = new Map();
  const frames = made.frames.map(({ canvas, hold }) => {
    if (!small.has(canvas)) small.set(canvas, resize(canvas, side));
    return { canvas: small.get(canvas), hold };
  });
  const { width, height } = frames[0].canvas;
  const input = { width, height, frames };
  if (moving.as === 'webm') return encodeVideo(input, moving.max);
  if (moving.as === 'webp') return webpMoving(input, moving.max);
  return gif(input, moving.max, moving.frames);
}

/** PNG when it fits the size limit, otherwise WebP, otherwise PNG with fewer colours. */
async function pngStill(canvas, max) {
  const png = await canvas.convertToBlob({ type: 'image/png' });
  if (png.size <= max) return { blob: png, ext: 'png' };
  for (const quality of [0.95, 0.88, 0.8, 0.7]) {
    const webp = await canvas.convertToBlob({ type: 'image/webp', quality });
    if (webp.type !== 'image/webp') break; // Safari can't write WebP
    if (webp.size <= max) return { blob: webp, ext: 'webp' };
  }
  const { width, height } = canvas;
  const original = canvas.getContext('2d').getImageData(0, 0, width, height);
  for (const step of [4, 8, 16, 32]) {
    const ctx = makeCanvas(width, height);
    const img = new ImageData(new Uint8ClampedArray(original.data), width, height);
    for (let i = 0; i < img.data.length; i++) if (i % 4 !== 3) img.data[i] = Math.round(img.data[i] / step) * step;
    ctx.putImageData(img, 0, 0);
    const blob = await ctx.canvas.convertToBlob({ type: 'image/png' });
    if (blob.size <= max) return { blob, ext: 'png' };
  }
  throw new Error(`This sticker is too detailed to fit in ${size(max)}.`);
}
