// Turns artwork into the frames of a moving sticker.
import { makeCanvas } from './raster.js';
import { fitSticker, withOutline, castShadow } from './sticker.js';

export const FPS = 30;
export const MAX_TICKS = 89; // just under Telegram's limit of 3 seconds

const TAU = Math.PI * 2;
const wave = t => Math.sin(t * TAU);

/**
 * Ready-made movements. `seconds` is one loop at normal speed.
 * `at(t)` gives the pose for t in 0..1: turn (radians), size, squash (wider and shorter), and shifts as a share of the artwork.
 * `pivot` is the point it turns and grows around, as a share of the artwork's box.
 */
export const MOVES = {
  wiggle: { seconds: 0.8, pivot: [0.5, 0.6], at: t => ({ turn: 0.13 * wave(t) }) },
  sway: { seconds: 2, pivot: [0.5, 1], at: t => ({ turn: 0.1 * wave(t) }) },
  bounce: {
    seconds: 0.9, pivot: [0.5, 1],
    at: t => {
      const air = 0.8; // the rest of the loop is the squash on landing
      if (t < air) { const p = t / air; return { y: -0.22 * 4 * p * (1 - p), squash: -0.04 * Math.sin(Math.PI * p) }; }
      return { squash: 0.12 * Math.sin((Math.PI * (t - air)) / (1 - air)) };
    },
  },
  pulse: { seconds: 1, pivot: [0.5, 0.5], at: t => ({ size: 0.94 - 0.06 * Math.cos(t * TAU) }) },
  spin: { seconds: 2, pivot: [0.5, 0.5], at: t => ({ turn: t * TAU }) },
  shake: { seconds: 0.4, pivot: [0.5, 0.5], at: t => ({ x: 0.02 * wave(t * 2), y: 0.012 * wave(t * 3), turn: 0.025 * wave(t) }) },
};

/** Slider position to speed: 0 is normal, each 2 steps doubles or halves it. */
export const speedOf = steps => 2 ** (steps / 2);

/** Which picture shows at each tick of 1/30 s, given how long each should stay up. Always fits the time limit. */
export function timing(delays, speed = 1) {
  const total = delays.reduce((a, b) => a + b, 0) / speed;
  const ticks = Math.min(MAX_TICKS, Math.max(Math.min(delays.length, MAX_TICKS), Math.round(total * FPS)));
  const sum = delays.reduce((a, b) => a + b, 0);
  let index = 0;
  let until = delays[0] / sum;
  return Array.from({ length: ticks }, (_, tick) => {
    while (index < delays.length - 1 && (tick + 0.5) / ticks > until) until += delays[++index] / sum;
    return index;
  });
}

/** Ticks as [{ canvas, hold }], with repeats joined into one longer frame. */
function held(order, canvases) {
  const out = [];
  let last = null;
  for (const i of order) {
    if (i === last) out[out.length - 1].hold++;
    else out.push({ canvas: canvases[i], hold: 1 });
    last = i;
  }
  return out;
}

/** Frames from the file itself. */
export function finishFrames({ frames, delays }, options, speed) {
  const order = timing(delays ?? frames.map(() => 1 / 8), speed);
  const used = new Set(order);
  const fit = fitSticker(frames[0].width, frames[0].height, { ...options, even: true });
  const canvases = frames.map((frame, i) => {
    if (!used.has(i)) return null;
    const ctx = makeCanvas(fit.width, fit.height, true);
    if (options.shadow) castShadow(ctx);
    ctx.drawImage(withOutline(frame, fit, options, 1, used.size <= 12), 0, 0);
    return ctx.canvas;
  });
  return { width: fit.width, height: fit.height, frames: held(order, canvases) };
}

const matrix = ({ turn = 0, size = 1, squash = 0, x = 0, y = 0 }, [px, py], w, h) => {
  const sx = size * (1 + squash);
  const sy = size * (1 - squash);
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const [a, b, c, d] = [cos * sx, sin * sx, -sin * sy, cos * sy];
  const cx = px * w;
  const cy = py * h;
  return [a, b, c, d, cx + x * w - a * cx - c * cy, cy + y * h - b * cx - d * cy];
};

/** Outermost visible points: the first and last pixel of every row. */
function rim(art) {
  const { width: w, height: h } = art;
  const { data } = art.getContext('2d').getImageData(0, 0, w, h);
  const points = [];
  for (let y = 0; y < h; y++) {
    let from = 0;
    let to = w - 1;
    while (from < w && data[(y * w + from) * 4 + 3] <= 4) from++;
    if (from === w) continue;
    while (data[(y * w + to) * 4 + 3] <= 4) to--;
    points.push([from, y], [to + 1, y], [from, y + 1], [to + 1, y + 1]);
  }
  return points;
}

/** Moves still artwork around. */
export function finishMove(art, move, options, speed) {
  const { seconds, pivot, at } = MOVES[move];
  const ticks = Math.min(MAX_TICKS, Math.max(6, Math.round((seconds / speed) * FPS)));
  const poses = Array.from({ length: ticks }, (_, i) => matrix(at(i / ticks), pivot, art.width, art.height));
  // Room for every pose, so nothing is cut off at any point in the loop.
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  const points = rim(art);
  for (const [a, b, c, d, e, f] of poses) {
    for (const [x, y] of points) {
      const X = a * x + c * y + e;
      const Y = b * x + d * y + f;
      if (X < box.left) box.left = X;
      if (X > box.right) box.right = X;
      if (Y < box.top) box.top = Y;
      if (Y > box.bottom) box.bottom = Y;
    }
  }
  const w = box.right - box.left;
  const h = box.bottom - box.top;
  const fit = fitSticker(w, h, { ...options, even: true });
  const scale = Math.min(fit.w / w, fit.h / h);
  // The outline is drawn once and moves with the artwork. The shadow is cast per frame, so it always falls downwards.
  const margin = options.outline + 2;
  const zoom = 2;
  const body = withOutline(art, {
    width: art.width * scale + margin * 2, height: art.height * scale + margin * 2,
    x: margin, y: margin, w: art.width * scale, h: art.height * scale,
  }, options, zoom, false);
  const frames = poses.map(([a, b, c, d, e, f]) => {
    const ctx = makeCanvas(fit.width, fit.height, true);
    if (options.shadow) castShadow(ctx);
    const left = fit.x + (fit.w - w * scale) / 2 + (e - box.left) * scale;
    const top = fit.y + (fit.h - h * scale) / 2 + (f - box.top) * scale;
    ctx.setTransform(a, b, c, d, left, top);
    ctx.drawImage(body, -margin, -margin, body.width / zoom, body.height / zoom);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return { canvas: ctx.canvas, hold: 1 };
  });
  return { width: fit.width, height: fit.height, frames };
}
