// Sizes artwork like a sticker, and gives it its outline and shadow.
// Everything is laid out on a sheet with a longest side of 512, which is also Telegram's sticker size.
import { makeCanvas, halve, alphaOf, distanceField, coverageCanvas } from './raster.js';

export const SIDE = 512;
const SHADOW = { blur: 10, dy: 3, alpha: 0.38, side: 8, top: 5, bottom: 12 };

/** Where the artwork goes on the sticker, leaving room for the outline and shadow. */
export function fitSticker(w, h, { outline = 0, shadow = false, even = false, square = false } = {}) {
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
  if (square) {
    const [aw, ah] = [Math.max(1, w * scale), Math.max(1, h * scale)];
    return { width: SIDE, height: SIDE, scale, x: left + (SIDE - padX - aw) / 2, y: top + (SIDE - padY - ah) / 2, w: aw, h: ah };
  }
  return { width, height, scale, x: left, y: top, w: width - padX || 1, h: height - padY || 1 };
}

export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

/**
 * Artwork at its final size, and the shape of its outline to go behind it.
 * @param box   where the artwork goes: { width, height, x, y, w, h }
 * @param zoom  how much larger than that to draw it all
 * @param fine  trace the outline at double size, which keeps curves smoothest
 */
export function outlined(art, box, { outline, outlineColor }, zoom = 1, fine = true) {
  // Halve first so the last resize is always less than 2x, which every browser does well.
  const halvings = Math.max(0, Math.floor(Math.log2(art.width / (box.w * zoom))));
  const source = halve(art, halvings);
  const place = (z, readback) => {
    const ctx = makeCanvas(box.width * z, box.height * z, readback);
    ctx.drawImage(source, 0, 0, art.width / 2 ** halvings, art.height / 2 ** halvings, box.x * z, box.y * z, box.w * z, box.h * z);
    return ctx;
  };
  const body = place(zoom, false).canvas;
  if (!outline) return { body, backing: null };
  const z = fine ? zoom * 2 : zoom;
  const w = Math.ceil(box.width * z);
  const h = Math.ceil(box.height * z);
  const { data } = place(z, true).getImageData(0, 0, w, h);
  const distance = distanceField(alphaOf(data), w, h, { faintest: 0.1 });
  const reach = outline * z + 0.5;
  const backing = makeCanvas(body.width, body.height);
  backing.drawImage(coverageCanvas(w, h, hexToRgb(outlineColor), i => reach - distance[i]), 0, 0, body.width, body.height);
  return { body, backing: backing.canvas };
}

/** Outline and artwork in one picture. With rainbow, `turn` (0..1) is how far round the colours have gone. */
export function joined({ body, backing }, rainbow = false, turn = 0) {
  if (!backing) return body;
  const ctx = makeCanvas(body.width, body.height);
  ctx.drawImage(backing, 0, 0);
  if (rainbow) {
    const colours = ctx.createConicGradient(turn * Math.PI * 2, body.width / 2, body.height / 2);
    for (let i = 0; i <= 12; i++) colours.addColorStop(i / 12, `hsl(${(i * 30) % 360} 95% 64%)`);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = colours;
    ctx.fillRect(0, 0, body.width, body.height);
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.drawImage(body, 0, 0);
  return ctx.canvas;
}

/** Everything drawn on this context from now on casts the sticker's soft shadow. */
export function castShadow(ctx) {
  ctx.shadowColor = `rgba(0,0,0,${SHADOW.alpha})`;
  ctx.shadowBlur = SHADOW.blur;
  ctx.shadowOffsetY = SHADOW.dy;
}
