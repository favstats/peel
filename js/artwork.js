// What every opened file can do, whatever its format: measure, tidy, crop and cache its artwork.
import { makeCanvas, alphaBounds } from './raster.js';
import { findSpecks, eraseSpecks } from './specks.js';
import { findBackdrop, eraseBackdrop } from './backdrop.js';

export const WORK_SIDE = 640; // artwork is rendered with its longest side between this and twice this
export const FRAME_SIDE = 512; // the same for each frame of an animation
export const MAX_FRAMES = 89; // just under Telegram's 3 seconds at 30 frames per second

/**
 * Tidying choices, called `tidy` throughout:
 *   clean   leave out stray specks
 *   cutout  make a plain background see-through
 */
export class Artwork {
  constructor(width, height) {
    this.bounds = { left: 0, top: 0, right: width, bottom: height };
    this.artCache = new Map();
    this.toSrgb = null;
  }

  cached(key, make) {
    if (this.artCache.has(key)) return this.artCache.get(key);
    const result = make();
    if (this.artCache.size > 60) this.artCache.delete(this.artCache.keys().next().value);
    this.artCache.set(key, result);
    return result;
  }

  /** Runs make(tidy) with only the tidying that has something to do, and reports what was found. */
  tidied(key, { clean = false, cutout = false }, make) {
    const once = tidy => this.cached(`${tidy.clean}:${tidy.cutout}:${key}`, () => make(tidy));
    const plain = once({ clean: false, cutout: false });
    if (!plain) return null;
    const cut = cutout && plain.backdrop ? once({ clean: false, cutout: true }) ?? plain : plain;
    const done = clean && cut.specks ? once({ clean: true, cutout: cut !== plain }) ?? cut : cut;
    return { ...done, specks: cut.specks, backdrop: plain.backdrop };
  }

  levelFor(rect, side = WORK_SIDE) {
    const longest = Math.max(rect.right - rect.left, rect.bottom - rect.top);
    return Math.max(0, Math.floor(Math.log2(longest / side)));
  }

  areaOf(area, unit) {
    return {
      left: Math.max(0, (area.left - 1) * unit), top: Math.max(0, (area.top - 1) * unit),
      right: Math.min(this.bounds.right, (area.right + 1) * unit), bottom: Math.min(this.bounds.bottom, (area.bottom + 1) * unit),
    };
  }

  /**
   * Cropped artwork. A rough pass finds where it is, a second one draws just that area at the right detail.
   * @param draw  (rect, level) => canvas
   */
  focus(draw, tidy, extra) {
    const coarse = this.levelFor(this.bounds);
    const first = this.crop(draw(this.bounds, coarse), tidy);
    if (!first) return null;
    const rect = this.areaOf(first.area, 1 << coarse);
    const fine = this.levelFor(rect);
    const closer = fine < coarse ? this.crop(draw(rect, fine), tidy, { ...first, size: first.size * 2 ** (coarse - fine) }) : null;
    return this.cut(closer ?? first, 1 << (closer ? fine : coarse), extra);
  }

  /**
   * Where the artwork is on a canvas, after tidying, and what tidying could still do.
   * @param known  size and backdrop from an earlier, rougher look
   */
  crop(canvas, tidy = {}, known = {}) {
    const found = this.cropAll([canvas], tidy, known);
    return found && { ...found, canvas: found.canvases[0] };
  }

  /** The same for several frames, measured as if stacked. */
  cropAll(canvases, { clean, cutout } = {}, { size = null, backdrop = null } = {}) {
    const { width, height } = canvases[0];
    const images = canvases.map(c => c.getContext('2d').getImageData(0, 0, width, height));
    backdrop ??= findBackdrop(images[0].data, width, height);
    let changed = false;
    if (cutout && backdrop) {
      images.forEach(({ data }) => eraseBackdrop(data, width, height, backdrop));
      changed = true;
    }
    const most = new Uint8ClampedArray(width * height);
    for (const { data } of images) for (let i = 0; i < most.length; i++) if (data[i * 4 + 3] > most[i]) most[i] = data[i * 4 + 3];
    let area = alphaBounds(most, width, height, 4, 1);
    if (!area) return null;
    size ??= Math.max(area.right - area.left, area.bottom - area.top);
    const specks = findSpecks(i => most[i], width, height, size);
    const contexts = changed || (clean && specks.length) ? images.map(image => {
      const ctx = makeCanvas(width, height, true);
      ctx.putImageData(image, 0, 0);
      return ctx;
    }) : canvases.map(c => c.getContext('2d'));
    if (clean && specks.length) {
      contexts.forEach(ctx => eraseSpecks(ctx, specks));
      for (const s of specks) for (let y = s.top; y < s.bottom; y++) most.fill(0, y * width + s.left, y * width + s.right);
      area = alphaBounds(most, width, height, 4, 1);
      if (!area) return null;
    }
    return { canvases: contexts.map(c => c.canvas), area, size, specks: specks.length, backdrop };
  }

  cut({ canvas, area, specks, backdrop }, unit, extra) {
    const w = area.right - area.left;
    const h = area.bottom - area.top;
    const ctx = makeCanvas(w, h);
    ctx.drawImage(canvas, -area.left, -area.top);
    const image = ctx.getImageData(0, 0, w, h);
    const { data } = image;
    let clear = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] < 200) clear++;
    if (this.toSrgb) { this.toSrgb(data); ctx.putImageData(image, 0, 0); }
    return { canvas: ctx.canvas, sourceSide: Math.max(w, h) * unit, opaque: clear < (w + h) * 2.1, specks, backdrop, ...extra };
  }

  /**
   * Frames cut to one shared area.
   * @param draw  async (rect, level) => [canvas]
   */
  async focusAll(draw, tidy, extra) {
    const coarse = this.levelFor(this.bounds, FRAME_SIDE / 2);
    const rough = this.cropAll(await draw(this.bounds, coarse), tidy);
    if (!rough) return null;
    const rect = this.areaOf(rough.area, 1 << coarse);
    const fine = this.levelFor(rect, FRAME_SIDE);
    const closer = this.cropAll(await draw(rect, fine), tidy, { backdrop: rough.backdrop, size: rough.size * 2 ** (coarse - fine) });
    const best = closer ?? rough;
    const cuts = best.canvases.map(canvas => this.cut({ ...best, canvas }, 1 << (closer ? fine : coarse), {}));
    return {
      frames: cuts.map(c => c.canvas), sourceSide: cuts[0].sourceSide, opaque: cuts.every(c => c.opaque),
      specks: best.specks, backdrop: best.backdrop, ...extra,
    };
  }
}

/** Thins out steps that wouldn't fit the time limit anyway, keeping an even spread and the total time. */
export function thin(steps) {
  if (steps.length <= MAX_FRAMES) return steps;
  const every = steps.length / MAX_FRAMES;
  return Array.from({ length: MAX_FRAMES }, (_, i) => {
    const group = steps.slice(Math.floor(i * every), Math.floor((i + 1) * every));
    return { ...group[0], delay: group[0].delay && group.reduce((sum, s) => sum + s.delay, 0) };
  });
}
