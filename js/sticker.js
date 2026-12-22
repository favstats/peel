// Turns finished artwork into something Telegram accepts:
// transparent, longest side exactly 512 px, no more than 512 KB.
import { makeCanvas, halve, distanceField, coverageCanvas } from './raster.js';

export const SIDE = 512;
export const MAX_BYTES = 512 * 1024;
const SHADOW = { blur: 10, dy: 3, alpha: 0.38, side: 8, top: 5, bottom: 12 };

/** Where the artwork goes on the sticker, leaving room for the outline and shadow. */
export function fitSticker(w, h, { outline = 0, shadow = false } = {}) {
  const edge = outline > 0 ? outline + 1 : 0;
  const left = edge + (shadow ? SHADOW.side : 0);
  const top = edge + (shadow ? SHADOW.top : 0);
  const bottom = edge + (shadow ? SHADOW.bottom : 0);
  const padX = left * 2;
  const padY = top + bottom;
  const scaleX = (SIDE - padX) / w;
  const scaleY = (SIDE - padY) / h;
  const scale = Math.min(scaleX, scaleY);
  const width = scaleX <= scaleY ? SIDE : Math.min(SIDE, Math.max(1, Math.round(w * scale + padX)));
  const height = scaleX <= scaleY ? Math.min(SIDE, Math.max(1, Math.round(h * scale + padY))) : SIDE;
  return { width, height, scale, x: left, y: top, w: width - padX || 1, h: height - padY || 1 };
}

export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

export function finishSticker(art, options) {
  const fit = fitSticker(art.width, art.height, options);
  // Halve first so the last resize is always less than 2x, which every browser does well.
  const halvings = Math.max(0, Math.floor(Math.log2(1 / fit.scale)));
  const source = halve(art, halvings);
  const place = (zoom, readback) => {
    const ctx = makeCanvas(fit.width * zoom, fit.height * zoom, readback);
    ctx.drawImage(source, 0, 0, art.width / 2 ** halvings, art.height / 2 ** halvings, fit.x * zoom, fit.y * zoom, fit.w * zoom, fit.h * zoom);
    return ctx;
  };

  const out = makeCanvas(fit.width, fit.height, true);
  let body = place(1, false).canvas;
  if (options.outline > 0) {
    // Traced at double size and shrunk, which keeps curves smooth.
    const w = fit.width * 2;
    const h = fit.height * 2;
    const { data } = place(2, true).getImageData(0, 0, w, h);
    const distance = distanceField(data, w, h);
    const reach = options.outline * 2 + 0.5;
    const backing = coverageCanvas(w, h, hexToRgb(options.outlineColor), i => reach - distance[i]);
    const joined = makeCanvas(fit.width, fit.height);
    joined.drawImage(backing, 0, 0, fit.width, fit.height);
    joined.drawImage(body, 0, 0);
    body = joined.canvas;
  }
  if (options.shadow) {
    out.shadowColor = `rgba(0,0,0,${SHADOW.alpha})`;
    out.shadowBlur = SHADOW.blur;
    out.shadowOffsetY = SHADOW.dy;
  }
  out.drawImage(body, 0, 0);
  return { canvas: out.canvas, scale: fit.scale };
}

/** PNG when it fits the size limit, otherwise WebP, otherwise PNG with fewer colours. */
export async function encodeSticker(canvas) {
  const png = await canvas.convertToBlob({ type: 'image/png' });
  if (png.size <= MAX_BYTES) return { blob: png, ext: 'png' };
  for (const quality of [0.95, 0.88, 0.8, 0.7]) {
    const webp = await canvas.convertToBlob({ type: 'image/webp', quality });
    if (webp.type !== 'image/webp') break; // Safari can't write WebP
    if (webp.size <= MAX_BYTES) return { blob: webp, ext: 'webp' };
  }
  const { width, height } = canvas;
  const original = canvas.getContext('2d').getImageData(0, 0, width, height);
  for (const step of [4, 8, 16, 32]) {
    const ctx = makeCanvas(width, height);
    const img = new ImageData(new Uint8ClampedArray(original.data), width, height);
    for (let i = 0; i < img.data.length; i++) if (i % 4 !== 3) img.data[i] = Math.round(img.data[i] / step) * step;
    ctx.putImageData(img, 0, 0);
    const blob = await ctx.canvas.convertToBlob({ type: 'image/png' });
    if (blob.size <= MAX_BYTES) return { blob, ext: 'png' };
  }
  throw new Error('This sticker is too detailed to fit in 512 KB.');
}
