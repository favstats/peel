// Everyday pictures: PNG, JPEG, WebP, AVIF and GIF, including the ones that move.
import { Artwork, thin } from './artwork.js';
import { makeCanvas, halve } from './raster.js';

const text = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to));

/** The kind of file, going by its first bytes rather than its name. */
export function pictureType(buffer) {
  const b = new Uint8Array(buffer, 0, Math.min(32, buffer.byteLength));
  if (text(b, 1, 4) === 'PNG') return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (text(b, 0, 4) === 'GIF8') return 'image/gif';
  if (text(b, 0, 4) === 'RIFF' && text(b, 8, 12) === 'WEBP') return 'image/webp';
  if (text(b, 4, 8) === 'ftyp' && /avi[fs]/.test(text(b, 8, 32))) return 'image/avif';
  return null;
}

export class PictureDocument extends Artwork {
  static async open(buffer, type) {
    let bitmap;
    try { bitmap = await createImageBitmap(new Blob([buffer], type ? { type } : {})); } catch {
      throw new Error(type ? 'This picture is damaged. Save it again as a PNG and try that.' : 'This isn’t a picture Peel can open. It takes PSD, PNG, JPG, WebP, AVIF and GIF files.');
    }
    const picture = new PictureDocument(bitmap.width, bitmap.height);
    picture.bitmap = bitmap;
    await picture.findFrames(buffer, type);
    return picture;
  }

  async findFrames(buffer, type) {
    this.count = 1;
    if (!type || type === 'image/jpeg' || typeof ImageDecoder === 'undefined') return;
    try {
      this.decoder = new ImageDecoder({ data: buffer, type });
      await Promise.all([this.decoder.completed, this.decoder.tracks.ready]);
      this.count = this.decoder.tracks.selectedTrack?.frameCount ?? 1;
    } catch { this.count = 1; }
    if (this.count < 2) { this.decoder?.close(); this.decoder = null; }
  }

  close() { this.bitmap.close(); this.decoder?.close(); }

  describe() {
    return {
      width: this.bounds.right, height: this.bounds.bottom,
      tree: [], roots: [], mode: 'whole', visible: { whole: [], split: [] }, hiddenBackgrounds: [],
      frames: this.count, flipbooks: {},
    };
  }

  /** One area of a picture that is drawn w x h large when whole. */
  part(source, w, h, { left, top, right, bottom }, level) {
    const unit = 1 << level;
    const ctx = makeCanvas((right - left) / unit, (bottom - top) / unit, true);
    ctx.drawImage(source, -left / unit, -top / unit, w, h);
    return ctx.canvas;
  }

  art(root, visible, tidy) {
    const smaller = [];
    return this.tidied('art', tidy, now => this.focus((rect, level) => {
      smaller[level] ??= level ? halve(this.bitmap, level) : this.bitmap;
      return this.part(smaller[level], smaller[level].width, smaller[level].height, rect, level);
    }, now, { notes: [] }));
  }

  async animation(root, visible, kind, { clean = false, cutout = false }) {
    const key = `${clean}:${cutout}`;
    if (this.lastAnimation?.key === key) return this.lastAnimation.result;
    const steps = thin(Array.from({ length: this.count }, (_, index) => ({ index, delay: 0.1 })));
    const delays = new Array(steps.length).fill(0);
    const result = await this.focusAll(async (rect, level) => {
      const canvases = [];
      delays.fill(0);
      let step = 0;
      for (let index = 0; index < this.count; index++) {
        const { image } = await this.decoder.decode({ frameIndex: index });
        while (step + 1 < steps.length && steps[step + 1].index <= index) step++;
        const seconds = (image.duration ?? 0) / 1e6;
        delays[step] += seconds > 0.011 ? seconds : 0.1; // browsers treat a missing delay the same way
        if (steps[step].index === index) canvases.push(this.part(image, this.bounds.right / 2 ** level, this.bounds.bottom / 2 ** level, rect, level));
        image.close();
      }
      return canvases;
    }, { clean, cutout }, { notes: [] });
    if (result) result.delays = [...delays];
    this.lastAnimation = { key, result };
    return result;
  }
}
