// Encodes frames as a Telegram video sticker: VP9 in WebM, with transparency, no more than 256 KB.
import { webm } from './webm.js';
import { FPS } from './motion.js';
import { makeCanvas } from './raster.js';

export const MAX_VIDEO_BYTES = 256 * 1024;
const CODEC = 'vp09.00.31.08';
const NEEDS = 'This browser can’t make moving stickers. Use a current version of Chrome, Edge, Safari or Firefox.';

const config = (width, height, bitrate) => ({ codec: CODEC, width, height, bitrate, framerate: FPS, latencyMode: 'quality' });

export async function canEncode() {
  if (typeof VideoEncoder === 'undefined') return false;
  try { return (await VideoEncoder.isConfigSupported(config(512, 512, 5e5))).supported; } catch { return false; }
}

/** Splits RGBA into a colour picture and a transparency picture, both as limited-range BT.601 I420. */
export function toPlanes(rgba, w, h) {
  const luma = w * h;
  const colour = new Uint8Array(luma * 1.5);
  const alpha = new Uint8Array(luma * 1.5).fill(128, luma);
  const cw = w / 2;
  const u = colour.subarray(luma, luma + luma / 4);
  const v = colour.subarray(luma + luma / 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const p = i * 4;
      colour[i] = 16.5 + 0.256788 * rgba[p] + 0.504129 * rgba[p + 1] + 0.097906 * rgba[p + 2];
      alpha[i] = rgba[p + 3];
    }
  }
  for (let y = 0; y < h / 2; y++) {
    for (let x = 0; x < cw; x++) {
      const p = (y * 2 * w + x * 2) * 4;
      const q = p + w * 4;
      // Weighted by visibility, so see-through neighbours don't tint the edge.
      let r = 0, g = 0, b = 0, sum = 0;
      for (const at of [p, p + 4, q, q + 4]) {
        const a = rgba[at + 3] + 0.01;
        r += rgba[at] * a; g += rgba[at + 1] * a; b += rgba[at + 2] * a; sum += a;
      }
      r /= sum; g /= sum; b /= sum;
      u[y * cw + x] = 128.5 - 0.148223 * r - 0.290993 * g + 0.439216 * b;
      v[y * cw + x] = 128.5 + 0.439216 * r - 0.367788 * g - 0.071427 * b;
    }
  }
  return { colour, alpha };
}

/** Gives invisible pixels the colour of a visible one nearby, so edges compress cleanly and nothing dark leaks in. */
export function bleed(rgba, w, h) {
  const visible = i => rgba[i * 4 + 3] !== 0;
  const paint = (to, from) => { const p = to * 4; const q = from * 4; rgba[p] = rgba[q]; rgba[p + 1] = rgba[q + 1]; rgba[p + 2] = rgba[q + 2]; };
  let source = -1; // the closest finished row so far
  const waiting = [];
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let last = -1;
    for (let x = 0; x < w; x++) {
      if (visible(row + x)) {
        if (last < 0) for (let k = 0; k < x; k++) paint(row + k, row + x);
        last = row + x;
      } else if (last >= 0) paint(row + x, last);
    }
    if (last < 0) {
      if (source < 0) waiting.push(row);
      else for (let x = 0; x < w; x++) paint(row + x, source + x);
      continue;
    }
    if (source < 0) for (const r of waiting) for (let x = 0; x < w; x++) paint(r + x, row + x);
    source = row;
  }
  return rgba;
}

/** Browsers label the colours as they like. This writes the true label, BT.601, into a key frame's header. */
export function labelColours(data) {
  if (data[0] >> 4 === 8 && data[1] === 0x49 && data[2] === 0x83 && data[3] === 0x42) data[4] = (data[4] & 0x1f) | (1 << 5);
  return data;
}

/**
 * Encodes pictures to exactly one chunk each. Safari drops frames when it falls behind on its bit budget,
 * which would put colour and transparency out of step. With careful = true, a dropped picture is sent again until it sticks.
 */
async function encodeStream(pictures, width, height, bitrate, careful = false) {
  const chunks = [];
  let failure = null;
  const encoder = new VideoEncoder({
    output: chunk => { const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data); chunks.push({ data: labelColours(data), key: chunk.type === 'key' }); },
    error: error => { failure = error; },
  });
  encoder.configure(config(width, height, bitrate));
  let sent = 0;
  const send = picture => {
    const frame = new VideoFrame(picture, {
      format: 'I420', codedWidth: width, codedHeight: height,
      timestamp: Math.round((sent * 1e6) / FPS), duration: Math.round(1e6 / FPS),
      colorSpace: { matrix: 'smpte170m', primaries: 'bt709', transfer: 'bt709', fullRange: false },
    });
    encoder.encode(frame, { keyFrame: sent++ === 0 });
    frame.close();
  };
  try {
    if (careful) {
      for (let i = 0; i < pictures.length; i++) {
        for (let tries = 0; chunks.length <= i && tries < 60; tries++) { send(pictures[i]); await encoder.flush(); }
        if (chunks.length !== i + 1) throw new Error('Your browser skipped some frames. Try again, or use another browser.');
      }
    } else {
      pictures.forEach(send);
      await encoder.flush();
    }
  } catch (error) { throw failure ?? error; }
  if (failure) throw failure;
  encoder.close();
  return chunks.length === pictures.length ? chunks : encodeStream(pictures, width, height, bitrate, true);
}

/** What to give up, in order, when an animation won't fit: smoothness first, then sharpness. */
const COMPROMISES = [{ every: 1, soften: 1 }, { every: 2, soften: 1 }, { every: 3, soften: 3 }, { every: 4, soften: 6 }];

/** The pictures to encode, one per tick. */
function pictures({ width, height, frames }, { every, soften }) {
  const colour = [];
  const alpha = [];
  const ticks = frames.flatMap(f => Array(f.hold).fill(f.canvas));
  const made = new Map();
  ticks.forEach((_, i) => {
    const canvas = ticks[i - (i % every)];
    if (!made.has(canvas)) {
      const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
      const planes = toPlanes(bleed(data, width, height), width, height);
      if (soften > 1) {
        const small = makeCanvas(width / soften, height / soften);
        small.drawImage(canvas, 0, 0, small.canvas.width, small.canvas.height);
        const soft = makeCanvas(width, height, true);
        soft.drawImage(small.canvas, 0, 0, width, height);
        planes.colour = toPlanes(bleed(soft.getImageData(0, 0, width, height).data, width, height), width, height).colour;
      }
      made.set(canvas, planes);
    }
    colour.push(made.get(canvas).colour);
    alpha.push(made.get(canvas).alpha);
  });
  return { colour, alpha };
}

/** @param made  { width, height, frames: [{ canvas, hold }] } where hold counts 1/30 s ticks */
export async function encodeVideo(made) {
  if (!(await canEncode())) throw new Error(NEEDS);
  const { width, height } = made;
  const ticks = made.frames.reduce((n, f) => n + f.hold, 0);
  const duration = (ticks * 1000) / FPS;
  let budget = (MAX_VIDEO_BYTES * 1.2 * 8000) / duration; // bits per second; encoders usually land well under what they're given
  for (const compromise of COMPROMISES) {
    const { colour, alpha } = pictures(made, compromise);
    let before = Infinity;
    for (let attempt = 0; attempt < 3; attempt++) {
      const [c, a] = await Promise.all([
        encodeStream(colour, width, height, Math.round(budget * 0.7)),
        encodeStream(alpha, width, height, Math.round(budget * 0.3)),
      ]);
      const file = webm({
        width, height, fps: FPS, duration,
        frames: c.map((f, i) => ({ time: Math.round((i * 1000) / FPS), key: f.key && a[i].key, colour: f.data, alpha: a[i].data })),
      });
      if (file.length <= MAX_VIDEO_BYTES) return { blob: new Blob([file], { type: 'video/webm' }), ext: 'webm', seconds: duration / 1000 };
      const over = file.length / MAX_VIDEO_BYTES;
      budget = Math.max(60000, budget * Math.min(0.8, 0.85 / over));
      if (file.length > before * 0.85) break; // asking for less has stopped helping
      before = file.length;
    }
  }
  throw new Error('This animation is too detailed to fit in 256 KB. Raise the speed to shorten it.');
}
