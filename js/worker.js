import { PsdDocument } from './document.js';
import { finishSticker, encodeSticker } from './sticker.js';

const documents = new Map();

const handlers = {
  open({ doc, buffer }) {
    const opened = new PsdDocument(buffer);
    documents.set(doc, opened);
    return { result: opened.describe() };
  },
  async sample() {
    const { samplePsd } = await import('./sample.js');
    const buffer = samplePsd();
    return { result: buffer, transfer: [buffer] };
  },
  close({ doc }) {
    documents.delete(doc);
    return { result: null };
  },
  async render({ doc, root, visible, options, encode }) {
    const art = documents.get(doc)?.art(root, new Set(visible));
    if (!art) return { result: null };
    const { canvas, scale } = finishSticker(art.canvas, options);
    const info = {
      width: canvas.width, height: canvas.height,
      opaque: art.opaque, notes: art.notes, small: art.sourceSide < 360,
      scale,
    };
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
