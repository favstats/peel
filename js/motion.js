// Puts a sticker together: artwork, outfit, outline, shadow, floating extras, and how it all moves.
import { makeCanvas } from './raster.js';
import { fitSticker, outlined, joined, castShadow } from './sticker.js';
import { sprinkle, floats } from './party.js';
import { dress, arrangeItems } from './dress.js';
import { ITEMS } from './accessories.js';
import { drawPuppet, isLocal, pose as matrix, rim, momentOf, momentKey, mover, gridOf, seatOf, both, apply, IDENTITY, ITEM_MOVES } from './puppet.js';
import { FPS } from './steps.js';

export const MAX_TICKS = 89; // just under Telegram's limit of 3 seconds
const EXTRAS_TICKS = 54; // extras need a moment to drift by, so short loops repeat until they've had it

const TAU = Math.PI * 2;
const wave = t => Math.sin(t * TAU);
/** A soft bump between two moments, and 0 the rest of the time. */
const bump = (t, from, to) => (t > from && t < to ? Math.sin((Math.PI * (t - from)) / (to - from)) ** 2 : 0);
const hop = (t, from, to) => (t > from && t < to ? 4 * ((t - from) / (to - from)) * (1 - (t - from) / (to - from)) : 0);
const ease = t => t * t * (3 - 2 * t);

/**
 * Ready-made movements. `seconds` is one loop at normal speed.
 * `at(t)` gives the pose for t in 0..1: turn (radians), size, squash (wider and shorter), wide (width only), and shifts as a share of the artwork.
 * `pivot` is the point it turns and grows around, as a share of the artwork's box.
 * `window` hides whatever leaves the artwork's own box, plus a little headroom.
 * Every loop starts on a clear view of the artwork, because apps show the first frame when nothing is moving.
 */
export const MOVES = {
  hold: { seconds: 2.4, pivot: [0.5, 0.5], at: () => ({}) },
  float: { seconds: 2.4, pivot: [0.5, 0.5], at: t => ({ y: -0.05 * wave(t), turn: 0.035 * Math.sin(TAU * t + 1) - 0.035 * Math.sin(1) }) },
  sway: { seconds: 2, pivot: [0.5, 1], at: t => ({ turn: 0.1 * wave(t) }) },
  pulse: { seconds: 1, pivot: [0.5, 0.5], at: t => ({ size: 0.94 - 0.06 * Math.cos(t * TAU) }) },
  heartbeat: { seconds: 1.1, pivot: [0.5, 0.6], at: t => ({ size: 0.9 + 0.1 * bump(t, 0.1, 0.34) + 0.07 * bump(t, 0.32, 0.56) }) },
  wiggle: { seconds: 0.8, pivot: [0.5, 0.6], at: t => ({ turn: 0.13 * wave(t) }) },
  bounce: {
    seconds: 0.9, pivot: [0.5, 1],
    at: t => (t < 0.8 ? { y: -0.22 * hop(t, 0, 0.8), squash: -0.04 * Math.sin(Math.PI * (t / 0.8)) } : { squash: 0.12 * Math.sin((Math.PI * (t - 0.8)) / 0.2) }),
  },
  dance: {
    seconds: 1, pivot: [0.5, 1],
    at: t => ({ x: 0.07 * wave(t), turn: 0.11 * wave(t), y: -0.07 * wave(t) ** 2, squash: 0.05 * Math.cos(2 * TAU * t) }),
  },
  jelly: { seconds: 1.2, pivot: [0.5, 1], at: t => ({ squash: 0.16 * Math.sin(3 * TAU * t) * (1 - t) ** 1.5, turn: 0.03 * Math.sin(2 * TAU * t) * (1 - t) }) },
  peekaboo: {
    seconds: 2, pivot: [0.5, 1], window: true,
    at: t => {
      const down = t < 0.45 ? 0 : t < 0.58 ? ease((t - 0.45) / 0.13) : t < 0.76 ? 1 : t < 0.88 ? 1 - ease((t - 0.76) / 0.12) : 0;
      return { y: down * 1.12, squash: t >= 0.88 ? -0.09 * Math.sin((Math.PI * (t - 0.88)) / 0.12) : 0.03 * wave(Math.min(1, t / 0.45)) };
    },
  },
  shake: { seconds: 0.4, pivot: [0.5, 0.5], at: t => ({ x: 0.02 * wave(t * 2), y: 0.012 * wave(t * 3), turn: 0.025 * wave(t) }) },
  spin: { seconds: 2, pivot: [0.5, 0.5], at: t => ({ turn: t * TAU }) },
  backflip: {
    seconds: 1.3, pivot: [0.5, 0.5],
    at: t => {
      const air = Math.min(1, Math.max(0, (t - 0.18) / 0.56));
      const squash = 0.14 * bump(t, 0, 0.2) + 0.12 * bump(t, 0.73, 0.95);
      return { turn: -TAU * ease(air), y: squash / 2 - 0.42 * hop(t, 0.18, 0.74), squash };
    },
  },
  coin: { seconds: 1.6, pivot: [0.5, 0.5], at: t => ({ wide: Math.cos(TAU * ease(t)), y: -0.04 * bump(t, 0, 1) }) },
  zoomies: {
    seconds: 1.5, pivot: [0.5, 1], window: true,
    at: t => ({ x: t < 0.5 ? 2.3 * t : 2.3 * (t - 1), y: -0.06 * Math.abs(Math.sin(2 * TAU * t)), turn: 0.06 * Math.sin(2 * TAU * t) }),
  },
};

/** Slider position to speed: 0 is normal, each 2 steps doubles or halves it. */
export const speedOf = steps => 2 ** (steps / 2);

/** Which picture shows at each tick of 1/30 s, given how long each should stay up. Always fits the time limit. */
export function timing(delays, speed = 1) {
  const sum = delays.reduce((a, b) => a + b, 0);
  const ticks = Math.min(MAX_TICKS, Math.max(Math.min(delays.length, MAX_TICKS), Math.round((sum / speed) * FPS)));
  let index = 0;
  let until = delays[0] / sum;
  return Array.from({ length: ticks }, (_, tick) => {
    while (index < delays.length - 1 && (tick + 0.5) / ticks > until) until += delays[++index] / sum;
    return index;
  });
}

/** Repeats a short loop so that floating extras get time to drift. */
export function stretch(loop, busy) {
  const times = busy ? Math.max(1, Math.min(Math.ceil(EXTRAS_TICKS / loop.length), Math.floor(MAX_TICKS / loop.length))) : 1;
  return Array.from({ length: times }, () => loop).flat();
}

/** Room for every pose, so nothing is cut off at any point in the loop. */
function roomFor(art, poses) {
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
  return box;
}

/** Floating extras need air around the artwork, and look odd on a very narrow sticker. */
function addAir(box) {
  const w = box.right - box.left;
  const h = box.bottom - box.top;
  const dx = (Math.max(w * 1.18, h * 0.85) - w) / 2;
  const dy = (Math.max(h * 1.14, w * 0.85) - h) / 2;
  return { left: box.left - dx, right: box.right + dx, top: box.top - dy, bottom: box.bottom + dy };
}

/**
 * Draws a sticker for every tick.
 * @param arts   pictures, all the same size
 * @param loop   [{ art: index, pose: matrix }], one per tick
 * @param still  one picture instead of a loop
 */
function assemble(arts, loop, options, { still = false, window = null } = {}) {
  const busy = floats(options.extras).length > 0;
  const rainbow = options.extras?.includes('rainbow') ?? false;
  const look = { ...options, outline: rainbow ? Math.max(options.outline, 8) : options.outline };
  const { width: aw, height: ah } = arts[0];
  const poses = [...new Set(loop.map(l => l.pose))];
  const moves = poses.length > 1;
  let box = window ?? (moves ? roomFor(arts[0], poses) : { left: 0, top: 0, right: aw, bottom: ah });
  if (busy) box = addAir(box);
  const w = box.right - box.left;
  const h = box.bottom - box.top;
  const fit = fitSticker(w, h, { ...look, even: !still });
  const [sx, sy] = [fit.w / w, fit.h / h];
  // The outline is drawn once per picture and moves with it. The shadow is cast per frame, so it always falls downwards.
  const margin = look.outline + 2;
  const zoom = moves ? 2 : 1;
  const used = new Set(loop.map(l => l.art));
  const fine = !moves && used.size <= 12;
  const [bw, bh] = [aw * sx, ah * sy];
  const bodies = arts.map((art, i) => (used.has(i) ? outlined(art, { width: bw + margin * 2, height: bh + margin * 2, x: margin, y: margin, w: bw, h: bh }, look, zoom, fine) : null));
  const plain = bodies.map(b => b && !rainbow && joined(b));
  const frames = [];
  let before = null;
  loop.forEach((now, tick) => {
    const animated = busy || rainbow;
    if (!animated && before && before.art === now.art && before.pose === now.pose) { frames[frames.length - 1].hold++; return; }
    before = now;
    const t = still ? 0.15 : tick / loop.length;
    const ctx = makeCanvas(fit.width, fit.height, true);
    if (busy) sprinkle(ctx, look.extras, t, fit.width, fit.height, false);
    const body = plain[now.art] || joined(bodies[now.art], true, t);
    const [a, b, c, d, e, f] = now.pose;
    ctx.save();
    if (window) {
      ctx.beginPath();
      ctx.rect(fit.x + (window.left - box.left) * sx - margin, 0, (window.right - window.left) * sx + margin * 2, fit.y + (window.bottom - box.top) * sy + margin);
      ctx.clip();
    }
    if (look.shadow) castShadow(ctx);
    ctx.transform(a, b, c, d, fit.x + (e - box.left) * sx, fit.y + (f - box.top) * sy);
    ctx.drawImage(body, -margin, -margin, body.width / zoom, body.height / zoom);
    ctx.restore();
    if (busy) sprinkle(ctx, look.extras, t, fit.width, fit.height, true);
    // `at` takes a point on the artwork to its place on the sheet, which is how the page finds what was clicked.
    frames.push({ canvas: ctx.canvas, hold: 1, art: now.art, at: [a * sx, b * sx, c * sy, d * sy, fit.x + (e - box.left) * sx, fit.y + (f - box.top) * sy] });
  });
  return { width: fit.width, height: fit.height, frames };
}

/** One still sticker. */
export function finishStill(art, options) {
  const { arts, places, seat } = dress([art], options);
  const { frames: [{ canvas, at }] } = assemble(arts, [{ art: 0, pose: IDENTITY }], options, { still: true });
  return { canvas, at, places, seat };
}

/** Frames from the file itself. */
export function finishFrames({ frames, delays }, options, speed) {
  const order = timing(delays ?? frames.map(() => 1 / 8), speed);
  const loop = stretch(order.map(art => ({ art, t: 0 })), floats(options.extras).length || isLocal(options));
  return finishLoop(frames, loop, 'hold', options, speed);
}

/** Moves still artwork around. */
export function finishMove(still, move, options, speed) {
  const ticks = Math.min(MAX_TICKS, Math.max(6, Math.round((MOVES[move].seconds / speed) * FPS)));
  const loop = Array.from({ length: ticks }, (_, i) => ({ art: 0, t: i / ticks }));
  return finishLoop([still], stretch(loop, floats(options.extras).length || isLocal(options)), move, options, speed);
}

function finishLoop(bare, loop, move, options, speed) {
  const { pivot, at, window } = MOVES[move];
  const posed = (w, h) => loop.map(({ art, t }) => ({ art, pose: move === 'hold' ? IDENTITY : matrix(at(t), pivot, w, h) }));
  const frameFor = (w, h) => window && { left: 0, right: w, top: -h * 0.12, bottom: h };
  if (isLocal(options)) return assemblePuppet(bare, posed, frameFor, options, speed);
  const { arts, places, seat } = dress(bare, options);
  const { width: w, height: h } = arts[0];
  // Repeats share their poses, so that a loop that's played twice is only drawn once.
  const poses = new Map();
  const steps = posed(w, h).map(({ art, pose }) => { const key = pose.join(); if (!poses.has(key)) poses.set(key, pose); return { art, pose: poses.get(key) }; });
  return { ...assemble(arts, steps, options, { window: frameFor(w, h) }), places, seat };
}

// ---------- Stickers with parts that move by themselves ----------

const grow = (box, x, y) => {
  if (x < box.left) box.left = x;
  if (x > box.right) box.right = x;
  if (y < box.top) box.top = y;
  if (y > box.bottom) box.bottom = y;
};
const nowhere = () => ({ left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });

/** The pieces of a sticker, drawn at the size they'll have on the sheet, each with an outline of its own. Together those make one outline. */
function cutOut(arts, worn, fit, options, look, used, zoom) {
  const { width: w, height: h } = arts[0];
  const { scale } = fit;
  const margin = Math.ceil(look.outline) + 2;
  const layers = (art, aw, ah) => {
    const { body, backing } = outlined(art, { width: aw + margin * 2, height: ah + margin * 2, x: margin, y: margin, w: aw, h: ah }, look, zoom, zoom < 2);
    return { body: { image: body }, backing: backing && { image: backing } };
  };
  const first = worn.find(list => list.length) ?? [];
  return {
    ...fit, margin, zoom, look, size: { w, h }, parts: options.parts ?? [],
    bodies: arts.map((art, i) => (used.has(i) ? layers(art, w * scale, h * scale) : null)),
    items: first.map(({ item, piece, place, behind }, i) => ({
      id: item.id, how: item.how, at: ITEMS[item.kind]?.at, behind, margin, w: place.w * scale, h: place.h * scale,
      places: worn.map(list => list[i]?.place),
      ...layers(piece.canvas, place.w * scale, place.h * scale),
    })),
  };
}

const lookOf = options => {
  const rainbow = options.extras?.includes('rainbow') ?? false;
  return { ...options, rainbow, outline: rainbow ? Math.max(options.outline, 8) : options.outline };
};

/** Sheet size and place for artwork that fills `box`, in pixels of the artwork. */
function layOut(box, look, still) {
  const fit = fitSticker(box.right - box.left, box.bottom - box.top, { ...look, even: !still });
  const scale = Math.min(fit.w / (box.right - box.left), fit.h / (box.bottom - box.top));
  return { width: fit.width, height: fit.height, scale, x: Math.round(fit.x - box.left * scale), y: Math.round(fit.y - box.top * scale) };
}

/** Everything visible at rest. */
function restingBox(arts, worn) {
  const box = { left: 0, top: 0, right: arts[0].width, bottom: arts[0].height };
  const still = () => 0;
  for (const { item, place, piece } of worn.flat()) {
    const seat = seatOf({ ...item, how: '' }, place, null, still);
    for (const [x, y] of rim(piece.canvas, 8)) grow(box, ...apply(seat, (x / piece.canvas.width) * place.w, (y / piece.canvas.height) * place.h));
  }
  return box;
}

/** The pieces for the page to play with. `keep` is the layout to stick to, so that nothing jumps while someone is at it. */
export function takeApart(art, options, keep = null) {
  const look = lookOf(options);
  const { arts, worn } = arrangeItems([art], options);
  const fit = keep && keep.of === arts[0].width ? keep : { ...layOut(restingBox(arts, worn), look, true), of: arts[0].width };
  return cutOut(arts, worn, fit, options, look, new Set([0]), 2);
}

function assemblePuppet(bare, posed, frameFor, options, speed) {
  const look = lookOf(options);
  const { arts, worn } = arrangeItems(bare, options);
  const { width: w, height: h } = arts[0];
  const rest = restingBox(arts, worn);
  const [rw, rh] = [rest.right - rest.left, rest.bottom - rest.top];
  const out = m => both(both([1, 0, 0, 1, rest.left, rest.top], m), [1, 0, 0, 1, -rest.left, -rest.top]);
  const loop = posed(rw, rh).map(({ art, pose }) => ({ art, pose: out(pose) }));
  const seconds = (loop.length / FPS) * speed;
  // Every movement goes round a whole number of times, so the loop has no seam.
  const clock = tick => round => ((tick / loop.length) * Math.max(1, Math.round(seconds / round))) % 1;
  const parts = options.parts ?? [];

  const used = new Set(loop.map(l => l.art));
  const grids = arts.map((art, i) => (parts.length && used.has(i) ? gridOf(art, w, h) : null));
  const doingAt = (art, beat) => (grids[art] ? momentOf(parts, grids[art], beat) : []);
  const rims = arts.map((art, i) => (used.has(i) ? rim(art, 5) : []));
  const hulls = new Map(worn.flat().map(({ item, piece }) => [item.id, rim(piece.canvas, 8).map(([x, y]) => [x / piece.canvas.width, y / piece.canvas.height])]));
  const air = frameFor(rw, rh);
  let box = air ? { left: rest.left + air.left, right: rest.left + air.right, top: rest.top + air.top, bottom: rest.top + air.bottom } : nowhere();
  if (!air) {
    const moved = [0, 0];
    loop.forEach(({ art, pose }, tick) => {
      const beat = clock(tick);
      const move = grids[art] ? mover(doingAt(art, beat), grids[art]) : (x, y, o) => { o[0] = 0; o[1] = 0; };
      for (const [x, y] of rims[art]) { move(x, y, moved); grow(box, ...apply(pose, x + moved[0], y + moved[1])); }
      for (const { item, place } of worn[art]) {
        const seat = both(pose, seatOf({ ...item, at: ITEMS[item.kind]?.at }, place, move, beat));
        const sway = item.how === 'wave' ? Math.min(0.16, (0.07 * place.w) / place.h) : 0;
        for (const [x, y] of hulls.get(item.id)) for (const dy of sway ? [-sway, sway] : [0]) grow(box, ...apply(seat, x * place.w, (y + dy) * place.h));
      }
    });
  }
  const window = air && { ...box };
  const busy = floats(options.extras).length > 0;
  if (busy) box = addAir(box);
  const fit = layOut(box, look, false);
  const turns = loop.some(l => l.pose.some((n, i) => Math.abs(n - IDENTITY[i]) > 1e-9));
  const puppet = cutOut(arts, worn, fit, options, look, used, 2);
  puppet.grids = grids;
  const { x: X, y: Y, scale } = fit;
  const onSheet = m => both(both([scale, 0, 0, scale, X, Y], m), [1 / scale, 0, 0, 1 / scale, -X / scale, -Y / scale]);
  const clip = window && [X + window.left * scale - puppet.margin, 0, (window.right - window.left) * scale + puppet.margin * 2, Y + window.bottom * scale + puppet.margin];
  const frames = [];
  let before = '';
  loop.forEach(({ art, pose }, tick) => {
    const beat = clock(tick);
    if (!busy && !look.rainbow) {
      // Between two blinks nothing changes, so one picture will do.
      const state = JSON.stringify([art, pose, momentKey(doingAt(art, beat)), worn[art].map(({ item }) => ITEM_MOVES[item.how] && beat(ITEM_MOVES[item.how].seconds))]);
      if (state === before) { frames[frames.length - 1].hold++; return; }
      before = state;
    }
    const t = tick / loop.length;
    const ctx = makeCanvas(fit.width, fit.height, true);
    if (busy) sprinkle(ctx, look.extras, t, fit.width, fit.height, false);
    drawPuppet(ctx, puppet, { art, pose: onSheet(pose), beat, turn: t, clip, fine: turns });
    if (busy) sprinkle(ctx, look.extras, t, fit.width, fit.height, true);
    frames.push({ canvas: ctx.canvas, hold: 1, art, at: both(onSheet(pose), [scale, 0, 0, scale, X, Y]) });
  });
  return { width: fit.width, height: fit.height, frames, places: worn.map(list => list.map(o => o.place)), seat: { x: 0, y: 0, w, h } };
}
