import { PsdDocument } from './document.js';
import { finishSticker, encodeSticker } from './sticker.js';
import { finishFrames, finishMove, speedOf, MOVES, FPS } from './motion.js';
import { encodeVideo, canEncode } from './video.js';

const documents = new Map();
let lastMoving = null; // finished frames of the newest moving sticker, so saving doesn't redraw them

function moving({ doc, root, visible, options, motion }) {
  const key = JSON.stringify([doc, root, visible, options, motion]);
  if (lastMoving?.key === key) return lastMoving;
  const file = documents.get(doc);
  const shown = new Set(visible);
  const speed = speedOf(motion.speed);
  const still = motion.kind in MOVES;
  const art = still ? file?.art(root, shown, options.clean) : file?.animation(root, shown, motion.kind, options.clean);
  if (!art) return null;
  const made = still ? finishMove(art.canvas, motion.kind, options, speed) : finishFrames(art, options, speed);
  const ticks = made.frames.reduce((n, f) => n + f.hold, 0);
  lastMoving = { key, made, info: { ...about(art), width: made.width, height: made.height, seconds: ticks / FPS } };
  return lastMoving;
}

const about = art => ({ opaque: art.opaque, notes: art.notes, small: art.sourceSide < 360, specks: art.specks });

const handlers = {
  async open({ doc, buffer }) {
    const opened = new PsdDocument(buffer);
    documents.set(doc, opened);
    return { result: { ...opened.describe(), canMove: await canEncode() } };
  },
  async sample() {
    const { samplePsd } = await import('./sample.js');
    const buffer = samplePsd();
    return { result: buffer, transfer: [buffer] };
  },
  close({ doc }) {
    documents.delete(doc);
    lastMoving = null;
    return { result: null };
  },
  async render({ doc, root, visible, options, motion, encode }) {
    if (motion) {
      const it = moving({ doc, root, visible, options, motion });
      if (!it) return { result: null };
      if (encode) return { result: { ...it.info, ...(await encodeVideo(it.made)) } };
      const frames = await Promise.all(it.made.frames.map(async ({ canvas, hold }) => ({ hold, bitmap: await createImageBitmap(canvas) })));
      return { result: { ...it.info, frames, fps: FPS }, transfer: frames.map(f => f.bitmap) };
    }
    const art = documents.get(doc)?.art(root, new Set(visible), options.clean);
    if (!art) return { result: null };
    const { canvas } = finishSticker(art.canvas, options);
    const info = { ...about(art), width: canvas.width, height: canvas.height };
    if (encode) return { result: { ...info, ...(await encodeSticker(canvas)) } };
    const bitmap = canvas.transferToImageBitmap();
    return { result: { ...info, bitmap }, transfer: [bitmap] };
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
