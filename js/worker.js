import { PsdDocument } from './document.js';
import { PictureDocument, pictureType } from './picture.js';
import { finishStill, finishFrames, finishMove, speedOf, MOVES } from './motion.js';
import { saveStill, saveMoving, abilities } from './save.js';
import { TARGETS } from './targets.js';
import { FPS } from './steps.js';
import { fontReady } from './lettering.js';
import { held } from './dress.js';
import { outlined, joined } from './sticker.js';

const documents = new Map();
let lastMoving = null; // finished frames of the newest moving sticker, so saving doesn't redraw them

async function moving({ doc, root, visible, options, motion }) {
  const key = JSON.stringify([doc, root, visible, options, motion]);
  if (lastMoving?.key === key) return lastMoving;
  const file = documents.get(doc);
  const shown = new Set(visible);
  const speed = speedOf(motion.speed);
  const still = motion.kind in MOVES;
  const art = still ? file?.art(root, shown, options) : await file?.animation(root, shown, motion.kind, options);
  if (!art) return null;
  const made = still ? finishMove(art.canvas, motion.kind, options, speed) : finishFrames(art, options, speed);
  const ticks = made.frames.reduce((n, f) => n + f.hold, 0);
  lastMoving = { key, made, info: { ...about(art, made), seconds: ticks / FPS } };
  return lastMoving;
}

const about = (art, { width, height }) => ({ opaque: art.opaque, notes: art.notes, small: art.sourceSide < 360, specks: art.specks, backdrop: !!art.backdrop, width, height });
/** The size of the saved file, which is smaller than the sheet it's drawn on for some targets. */
const sized = (info, { side }) => {
  const scale = side / Math.max(info.width, info.height);
  return { ...info, width: Math.round(info.width * scale), height: Math.round(info.height * scale) };
};
const isPsd = buffer => new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength))) === '8BPS';

const handlers = {
  async open({ doc, buffer }) {
    const picture = !isPsd(buffer);
    const opened = picture ? await PictureDocument.open(buffer, pictureType(buffer)) : new PsdDocument(buffer);
    documents.set(doc, opened);
    return { result: { ...opened.describe(), picture, abilities: await abilities() } };
  },
  async sample() {
    const { samplePsd } = await import('./sample.js');
    const buffer = samplePsd();
    return { result: buffer, transfer: [buffer] };
  },
  close({ doc }) {
    documents.get(doc)?.close?.();
    documents.delete(doc);
    lastMoving = null;
    return { result: null };
  },
  async render({ doc, root, visible, options, motion, target, encode }) {
    const goal = TARGETS[target];
    const { as } = motion ? goal.moving : goal.still;
    options = { ...options, square: goal.square, shadow: options.shadow && as !== 'gif' }; // GIFs can't have half see-through pixels
    if (options.items.some(i => i.kind === 'text')) await fontReady();
    if (motion) {
      const it = await moving({ doc, root, visible, options, motion });
      if (!it) return { result: null };
      const info = sized(it.info, goal);
      if (encode) return { result: { ...info, ...(await saveMoving(it.made, goal)) } };
      const frames = await Promise.all(it.made.frames.map(async ({ canvas, hold, art, at }) => ({ hold, art, at, bitmap: await createImageBitmap(canvas) })));
      return { result: { ...info, frames, places: it.made.places, fps: FPS }, transfer: frames.map(f => f.bitmap) };
    }
    const art = documents.get(doc)?.art(root, new Set(visible), options);
    if (!art) return { result: null };
    const { canvas, at, places } = finishStill(art.canvas, options);
    const info = sized(about(art, canvas), goal);
    if (encode) return { result: { ...info, ...(await saveStill(canvas, goal)) } };
    const bitmap = canvas.transferToImageBitmap();
    return { result: { ...info, bitmap, at, places: [places] }, transfer: [bitmap] };
  },
  /** The sticker without one of its items, and that item by itself with an outline of its own, ready to be dragged. */
  async lift({ doc, root, visible, options, target, id }) {
    const goal = TARGETS[target];
    options = { ...options, square: goal.square, shadow: options.shadow && goal.still.as !== 'gif' };
    const item = options.items.find(i => i.id === id);
    if (item?.kind === 'text') await fontReady();
    const art = item && documents.get(doc)?.art(root, new Set(visible), options);
    if (!art) return { result: null };
    const { canvas, at, places } = finishStill(art.canvas, options, id);
    const place = places.find(p => p.id === id);
    const piece = held(item, options.style, options.outlineColor, place, at[0]);
    const margin = Math.max(6, options.outline) + 4;
    const box = { width: piece.w + margin * 2, height: piece.h + margin * 2, x: margin, y: margin, w: piece.w, h: piece.h };
    const sticker = joined(outlined(piece.canvas, box, { outline: Math.max(6, options.outline), outlineColor: options.outlineColor }, 2));
    const [base, top] = [canvas.transferToImageBitmap(), sticker.transferToImageBitmap()];
    return { result: { base, piece: top, margin, at, place }, transfer: [base, top] };
  },
};

onmessage = async ({ data }) => {
  try {
    const { result, transfer = [] } = await handlers[data.type](data);
    postMessage({ call: data.call, result }, transfer);
  } catch (error) {
    postMessage({ call: data.call, error: error.message || String(error) });
  }
};
