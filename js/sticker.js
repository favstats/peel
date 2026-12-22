// Turns finished artwork into something Telegram accepts:
// transparent, longest side exactly 512 px, no more than 512 KB.
import { makeCanvas, halve, alphaOf, distanceField, coverageCanvas } from './raster.js';

export const SIDE = 512;
export const MAX_BYTES = 512 * 1024;
const SHADOW = { blur: 10, dy: 3, alpha: 0.38, side: 8, top: 5, bottom: 12 };

/** Where the artwork goes on the sticker, leaving room for the outline and shadow. */
export function fitSticker(w, h, { outline = 0, shadow = false, even = false } = {}) {
  const edge = outline > 0 ? outline + 1 : 0;
  const left = edge + (shadow ? SHADOW.side : 0);
  const top = edge + (shadow ? SHADOW.top : 0);
  const bottom = edge + (shadow ? SHADOW.bottom : 0);
  const padX = left * 2;
  const padY = top + bottom;
  const scaleX = (SIDE - padX) / w;
  const scaleY = (SIDE - padY) / h;
  const scale = Math.min(scaleX, scaleY);
  const step = even ? 2 : 1; // video needs even sizes
  const other = v => Math.min(SIDE, Math.max(step, Math.round(v / step) * step));
  const width = scaleX <= scaleY ? SIDE : other(w * scale + padX);
  const height = scaleX <= scaleY ? other(h * scale + padY) : SIDE;
  return { width, height, scale, x: left, y: top, w: width - padX || 1, h: height - padY || 1 };
}

export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

/**
 * Artwork with its outline behind it.
 * @param box   where the artwork goes: { width, height, x, y, w, h }
 * @param zoom  how much larger than that to draw it all
 * @param fine  trace the outline at double size, which keeps curves smoothest
 */
export function withOutline(art, box, { outline, outlineColor }, zoom = 1, fine = true) {
  // Halve first so the last resize is always less than 2x, which every browser does well.
  const halvings = Math.max(0, Math.floor(Math.log2(art.width / (box.w * zoom))));
  const source = halve(art, halvings);
  const place = (z, readback) => {
    const ctx = makeCanvas(box.width * z, box.height * z, readback);
    ctx.drawImage(source, 0, 0, art.width / 2 ** halvings, art.height / 2 ** halvings, box.x * z, box.y * z, box.w * z, box.h * z);
    return ctx;
  };
  const body = place(zoom, false).canvas;
  if (!outline) return body;
  const z = fine ? zoom * 2 : zoom;
  const w = Math.ceil(box.width * z);
  const h = Math.ceil(box.height * z);
  const { data } = place(z, true).getImageData(0, 0, w, h);
  const distance = distanceField(alphaOf(data), w, h, { faintest: 0.1 });
  const reach = outline * z + 0.5;
  const joined = makeCanvas(body.width, body.height);
  joined.drawImage(coverageCanvas(w, h, hexToRgb(outlineColor), i => reach - distance[i]), 0, 0, body.width, body.height);
  joined.drawImage(body, 0, 0);
  return joined.canvas;
}

/** Everything drawn on this context from now on casts the sticker's soft shadow. */
export function castShadow(ctx) {
  ctx.shadowColor = `rgba(0,0,0,${SHADOW.alpha})`;
  ctx.shadowBlur = SHADOW.blur;
  ctx.shadowOffsetY = SHADOW.dy;
}

export function finishSticker(art, options) {
  const fit = fitSticker(art.width, art.height, options);
  const out = makeCanvas(fit.width, fit.height, true);
  if (options.shadow) castShadow(out);
  out.drawImage(withOutline(art, fit, options), 0, 0);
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
