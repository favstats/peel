// A sticker whose parts move by themselves: painted parts of the artwork that bend, and accessories and words with a movement of their own.
// The page draws it live while someone is trying things out, and the worker draws the same thing for the file.
import { makeCanvas, alphaOf, distanceField } from './raster.js';
import { bend, drape } from './bend.js';
import { makeGrid, shapeOf, pulled, displace, company, owners, cellAt, PADDING } from './shape.js';
import { joined, castShadow, hexToRgb } from './sticker.js';

const TAU = Math.PI * 2;
const wave = t => Math.sin(t * TAU);
const swell = t => 0.5 - 0.5 * Math.cos(t * TAU);
const bump = (t, from, to) => (t > from && t < to ? Math.sin((Math.PI * (t - from)) / (to - from)) ** 2 : 0);

/**
 * How one part of the artwork can move. `seconds` is one round at normal speed, and every round begins at rest.
 * With `pulled`, the part goes the way it was dragged, and that's the moment it's all the way there.
 * `from` is where to begin when showing someone what they just picked.
 */
export const PART_MOVES = {
  path: { name: 'My path', seconds: 1.6, pulled: 0.5, at: (t, part) => ({ along: part.round ? t : swell(t) }) },
  swing: { name: 'Swing', seconds: 1.2, pulled: 0.25, at: t => ({ pull: wave(t) }) },
  spring: {
    name: 'Spring', seconds: 1.6, pulled: 0.22,
    at: t => {
      if (t < 0.22) return { pull: swell(t / 0.44) };
      const u = (t - 0.22) / 0.78;
      return { pull: Math.cos(TAU * 2.75 * u) * Math.exp(-3.6 * u) * (1 - u) };
    },
  },
  grow: { name: 'Grow', seconds: 1.2, at: t => ({ grow: 0.36 * swell(t) }) },
  blink: { name: 'Blink', seconds: 2.4, from: 0.55, at: t => ({ shut: 0.92 * (bump(t, 0.16, 0.27) + bump(t, 0.6, 0.71) + bump(t, 0.74, 0.85)) }) },
  twist: { name: 'Twist', seconds: 1.2, at: t => ({ twist: 0.5 * wave(t) }) },
};

/** How an accessory or words can move. `at` gives a pose like the ones in motion.js; `ripple` runs through it from one side to the other. */
export const ITEM_MOVES = {
  swing: { name: 'Swing', seconds: 1.2, at: (t, item) => (item.at === 'back' ? { wide: 1 - 0.34 * swell(t) } : { turn: (item.at ? 0.17 : 0.08) * wave(t) }) },
  bounce: {
    name: 'Bounce', seconds: 0.8, pivot: [0.5, 1],
    at: t => (t < 0.76 ? { y: -0.26 * 4 * (t / 0.76) * (1 - t / 0.76), squash: -0.05 * Math.sin((Math.PI * t) / 0.76) } : { squash: 0.13 * Math.sin((Math.PI * (t - 0.76)) / 0.24) }),
  },
  grow: { name: 'Grow', seconds: 1.2, at: t => ({ size: 1 + 0.2 * swell(t) }) },
  spin: { name: 'Spin', seconds: 2.4, pivot: [0.5, 0.5], at: t => ({ turn: TAU * t * t * (3 - 2 * t) }) },
  wave: { name: 'Wave', seconds: 1.2, at: () => ({}), ripple: t => t },
};

/** What an accessory hangs from, as a share of its box. */
const PIVOTS = { head: [0.5, 1], side: [0.5, 1], beside: [0.5, 1], neck: [0.5, 0] };

export const isLocal = ({ parts = [], items = [] }) => parts.some(p => p.how in PART_MOVES && !p.off) || items.some(i => i.how in ITEM_MOVES && !i.off);

export const pose = ({ turn = 0, size = 1, squash = 0, wide = 1, x = 0, y = 0 }, [px, py], w, h) => {
  // Never quite edge-on: a picture with no width at all can't be drawn.
  const sx = size * (1 + squash) * (Math.abs(wide) < 0.03 ? 0.03 : wide);
  const sy = size * (1 - squash);
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const [a, b, c, d] = [cos * sx, sin * sx, -sin * sy, cos * sy];
  const cx = px * w;
  const cy = py * h;
  return [a, b, c, d, cx + x * w - a * cx - c * cy, cy + y * h - b * cx - d * cy];
};
export const IDENTITY = [1, 0, 0, 1, 0, 0];
export const both = ([a, b, c, d, e, f], [A, B, C, D, E, F]) => [a * A + c * B, b * A + d * B, a * C + c * D, b * C + d * D, a * E + c * F + e, b * E + d * F + f];
export const apply = ([a, b, c, d, e, f], x, y) => [a * x + c * y + e, b * x + d * y + f];

/** A part's sizes are kept as shares of this, so it suits any artwork. */
export const span = (w, h) => Math.sqrt(w * h);

/** A map of the artwork, for finding what was painted on it. `image` is drawn at (x, y, w, h), in units of the artwork. */
export function gridOf(image, w, h, [ix, iy, iw, ih] = [0, 0, w, h]) {
  return makeGrid(w, h, (gw, gh, cell, pad) => {
    const ctx = makeCanvas(gw, gh, true);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, ix / cell + pad, iy / cell + pad, iw / cell, ih / cell);
    return ctx.getImageData(0, 0, gw, gh).data;
  });
}

/** A point on a path that was drawn, `s` from 0 to 1. It curves gently through all the points it has. */
export function alongPath({ path, round }, s) {
  const n = path.length / 2;
  const at = i => { const k = (round ? ((i % n) + n) % n : Math.min(n - 1, Math.max(0, i))) * 2; return [path[k], path[k + 1]]; };
  const f = s * (round ? n : n - 1);
  const i = Math.min(Math.floor(f), round ? n : n - 2);
  const t = f - i;
  const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
  return [0, 1].map(k => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t ** 3));
}

/**
 * Makes an even, calm path out of where a hand went. Every number is a share of the artwork's size.
 * @returns { path, round, straight }: `round` if it comes back to where it began
 */
export function tidyPath(trail) {
  const points = [[0, 0], ...trail].filter((p, i, all) => !i || Math.hypot(p[0] - all[i - 1][0], p[1] - all[i - 1][1]) > 1e-4);
  const upTo = [0];
  for (let i = 1; i < points.length; i++) upTo.push(upTo[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const long = upTo.at(-1);
  const end = points.at(-1);
  const furthest = Math.max(...points.map(p => Math.hypot(...p)));
  if (long < 0.01) return { path: [0, 0, 0, 0], round: false, straight: true };
  const round = Math.hypot(...end) < furthest * 0.4 && long > furthest * 2.4;
  const n = 28;
  let even = Array.from({ length: n }, (_, k) => {
    const d = (long * k) / (round ? n : n - 1);
    let i = 1;
    while (i < points.length - 1 && upTo[i] < d) i++;
    const t = Math.min(1, (d - upTo[i - 1]) / (upTo[i] - upTo[i - 1]));
    const drift = round ? k / n : 0; // so that it ends exactly where it began
    return [0, 1].map(c => points[i - 1][c] + (points[i][c] - points[i - 1][c]) * t - end[c] * drift);
  });
  for (let pass = 0; pass < 6; pass++) {
    even = even.map((p, i) => {
      if (!round && (i === 0 || i === n - 1)) return p;
      const [a, b] = [even[(i + n - 1) % n], even[(i + 1) % n]];
      return [0, 1].map(c => p[c] / 2 + (a[c] + b[c]) / 4);
    });
  }
  const start = even[0];
  return { path: even.flatMap(p => [p[0] - start[0], p[1] - start[1]]), round, straight: !round && long < Math.hypot(...end) * 1.2 };
}

/** What every part is doing at one moment. `beat(seconds)` says how far along a round of that length is, 0 to 1. */
export function momentOf(parts, grid, beat) {
  const u = span(grid.w, grid.h);
  return parts.flatMap(part => {
    const move = !part.off && PART_MOVES[part.how];
    if (!move && !part.pulling) return [];
    const shape = shapeOf(grid, part.strokes);
    if (!shape) return [];
    const { pull = 0, along, grow = 0, twist = 0, shut = 0 } = part.pulling ? { pull: 1 } : move.at(beat(move.seconds, part.since), part);
    const grab = part.grab ? [part.grab[0] * u, part.grab[1] * u] : [shape.tip.x, shape.tip.y];
    let doing = { x: 0, y: 0, turn: twist, size: grow };
    if (along !== undefined) { const [x, y] = alongPath(part, along); doing = pulled(shape, grid, grab, x * u, y * u); }
    else if (pull) {
      const { x, y, turn, size } = pulled(shape, grid, grab, part.dx * u, part.dy * u);
      doing = { x: x * pull, y: y * pull, turn: turn * pull, size: size * pull * pull };
    }
    // What's round a nose stretches along with it, over a wide enough area that nothing folds.
    let furthest = Math.hypot(part.dx, part.dy);
    if (part.path && part.how === 'path') for (let i = 0; i < part.path.length; i += 2) furthest = Math.max(furthest, Math.hypot(part.path[i], part.path[i + 1]));
    const eye = part.how === 'blink' && !part.pulling && part.eye && { x: part.eye.x * grid.w, y: part.eye.y * grid.h, r: part.eye.r * u };
    return [{ id: part.id, shape, ...doing, shut, eye, skirt: Math.max(shape.radius * 0.5 + grid.cell * 3, furthest * u * 1.65) }];
  });
}
/** The same moment as text, to see whether anything changed. */
export const momentKey = doing => doing.map(({ x, y, turn, size, shut }) => [x, y, turn, size, shut].map(n => n.toFixed(4))).join();

/** For finding out where any point of the artwork goes at one moment. */
export function mover(doing, grid) {
  if (!doing.length) return (x, y, out) => { out[0] = 0; out[1] = 0; };
  const { owner } = cutsOf(doing, grid);
  return (x, y, out) => displace(doing, grid, owner[cellAt(grid, x, y)], x, y, out);
}
function cutsOf(doing, grid) {
  // Which shapes there are changes far less often than what they're doing.
  const same = grid.cut && grid.cut.of.length === doing.length && doing.every((d, i) => d.shape === grid.cut.of[i].shape && !d.eye === !grid.cut.of[i].eye);
  if (!same) grid.cut = { ...owners(doing, grid), of: doing.map(({ shape, eye }) => ({ shape, eye })) };
  return grid.cut;
}

/** Where an item is at one moment, as a matrix from its own box (corner at 0, 0) to the artwork. */
export function seatOf(item, place, move, beat, held = false) {
  const { x, y, w, h, turn } = place;
  const along = [0, 0];
  move?.(x, y, along); // things worn on a part that moves go along with it
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const seat = [cos, sin, -sin, cos, x + along[0] - (cos * w - sin * h) / 2, y + along[1] - (sin * w + cos * h) / 2];
  const own = !held && ITEM_MOVES[item.how];
  return own ? both(seat, pose(own.at(beat(own.seconds, item.since), item), own.pivot ?? PIVOTS[item.at] ?? [0.5, 0.5], w, h)) : seat;
}

/** Outermost visible points: the first and last pixel of every row, or of every few rows. */
export function rim(art, every = 1) {
  const { width: w, height: h } = art;
  const ctx = makeCanvas(w, h, true);
  ctx.drawImage(art, 0, 0);
  const { data } = ctx.getImageData(0, 0, w, h);
  const points = [];
  for (let y = 0; y < h; y++) {
    let from = 0;
    let to = w - 1;
    while (from < w && data[(y * w + from) * 4 + 3] <= 4) from++;
    if (from === w) continue;
    const edge = y === 0 || y === h - 1 || data[((y - 1) * w + from) * 4 + 3] <= 4;
    if (y % every && !edge) continue;
    while (data[(y * w + to) * 4 + 3] <= 4) to--;
    points.push([from, y], [to + 1, y], [from, y + 1], [to + 1, y + 1]);
  }
  return points;
}

/**
 * A layer's pixels. When they're about to be drawn smaller, neighbours are averaged first, or fine edges would sparkle.
 * Drawing half a pixel over does exactly that, and `shift` says how far to look to make up for it.
 */
function pixels(layer, smaller = false) {
  const name = smaller ? 'averaged' : 'data';
  if (!layer[name]) {
    const ctx = makeCanvas(layer.image.width + 1, layer.image.height + 1, true);
    ctx.imageSmoothingQuality = 'low';
    ctx.drawImage(layer.image, smaller ? 0.5 : 0, smaller ? 0.5 : 0);
    layer[name] = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
  }
  return layer[name];
}
/** Where a layer's pixels are: its corner, and how many there are to a unit. */
const lying = (margin, zoom, z) => { const shift = zoom > z ? 0.5 / zoom : 0; return [-margin - shift, -margin - shift, zoom]; };

/** Copies the pixels of a layer that `keep` says belong together. */
function cutLayer(from, [fx, fy, fz], rect, grid, scale, keep) {
  const [x0, y0] = [Math.max(0, Math.floor((rect.left - fx) * fz) - 1), Math.max(0, Math.floor((rect.top - fy) * fz) - 1)];
  const [x1, y1] = [Math.min(from.width, Math.ceil((rect.right - fx) * fz) + 2), Math.min(from.height, Math.ceil((rect.bottom - fy) * fz) + 2)];
  const [width, height] = [Math.max(1, x1 - x0), Math.max(1, y1 - y0)];
  const data = new Uint8ClampedArray(width * height * 4);
  const { gw, gh, cell } = grid;
  const columns = Int32Array.from({ length: width }, (_, x) => Math.min(gw - 1, Math.max(0, Math.floor(((x + x0 + 0.5) / fz + fx) / scale / cell) + PADDING)));
  for (let y = 0; y < height && y + y0 < from.height; y++) {
    const row = Math.min(gh - 1, Math.max(0, Math.floor(((y + y0 + 0.5) / fz + fy) / scale / cell) + PADDING)) * gw;
    for (let x = 0; x < width; x++) {
      const [o, i] = [(y * width + x) * 4, ((y + y0) * from.width + x + x0) * 4];
      if (!from.data[i + 3] || !keep(row + columns[x], from.data[i], from.data[i + 1], from.data[i + 2])) continue;
      data[o] = from.data[i]; data[o + 1] = from.data[i + 1]; data[o + 2] = from.data[i + 2]; data[o + 3] = from.data[i + 3];
    }
  }
  return { data, width, height, at: [fx + x0 / fz, fy + y0 / fz, fz] };
}

const STEP = 32; // areas grow by this much at once, so they needn't be made anew at every step

/** The artwork with its parts bent, `z` pixels per unit. Returns { body, backing }, each an { image, x, y, w, h } with its place on the sheet. */
function bent({ body, backing }, puppet, grid, doing, z) {
  const { margin, zoom, scale, look: { outline, outlineColor } } = puppet;
  const [w, h] = [body.image.width / zoom, body.image.height / zoom];
  const place = image => ({ image, x: -margin, y: -margin, w, h });
  if (!doing.length) return { body: place(body.image), backing: backing && place(backing.image) };
  const cut = cutsOf(doing, grid);
  const inside = doing.filter(d => d.eye || d.shape.kind === 'inside');
  // The area where anything can change: every shape, with room to go where it's going.
  const rectOf = ({ left, top, right, bottom }, by) => ({ left: Math.floor(left * scale - by), top: Math.floor(top * scale - by), right: Math.ceil(right * scale + by), bottom: Math.ceil(bottom * scale + by) });
  const join = list => list.reduce((a, b) => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) }));
  const soft = inside.length ? join(inside.map(({ shape, eye, skirt }) => (eye ? rectOf({ left: eye.x - eye.r, right: eye.x + eye.r, top: eye.y - eye.r, bottom: eye.y + eye.r }, 2) : rectOf(company(shape, grid, skirt).box, 2)))) : null;
  const moved = [0, 0];
  const reached = doing.map(({ shape, eye, x, y }, i) => {
    if (eye || shape.kind === 'inside') return rectOf(shape.box, Math.hypot(x, y) * scale);
    const box = { ...shape.box };
    const [bw, bh] = [box.right - box.left, box.bottom - box.top];
    for (let k = 0; k <= 6; k++) for (let l = 0; l <= 6; l++) {
      const [px, py] = [shape.box.left + (bw * k) / 6, shape.box.top + (bh * l) / 6];
      displace(doing, grid, i, px, py, moved);
      box.left = Math.min(box.left, px + moved[0]); box.right = Math.max(box.right, px + moved[0]);
      box.top = Math.min(box.top, py + moved[1]); box.bottom = Math.max(box.bottom, py + moved[1]);
    }
    return rectOf(box, 6);
  });
  const wanted = join([...reached, ...(soft ? [soft] : [])]);
  if (body.cut !== cut || body.z !== z || JSON.stringify(soft) !== body.soft) { body.area = null; body.key = null; body.cut = cut; body.z = z; body.soft = JSON.stringify(soft); }
  const known = body.area;
  if (!known || wanted.left < known.left || wanted.top < known.top || wanted.right > known.right || wanted.bottom > known.bottom) {
    const all = known ? join([known, wanted]) : wanted;
    body.area = { left: Math.floor(all.left / STEP) * STEP, top: Math.floor(all.top / STEP) * STEP, right: Math.ceil(all.right / STEP) * STEP, bottom: Math.ceil(all.bottom / STEP) * STEP };
    body.key = null;
  }
  const { area } = body;
  const wider = by => ({ left: area.left - by, top: area.top - by, right: area.right + by, bottom: area.bottom + by });
  const reach = backing ? outline + 2 : 0;
  const near = wider(reach); // where the outline may change
  const around = wider(reach * 2); // what decides how
  const out = {
    left: Math.min(-margin, around.left), top: Math.min(-margin, around.top),
    right: Math.max(Math.ceil(w) - margin, around.right), bottom: Math.max(Math.ceil(h) - margin, around.bottom),
  };
  const [W, H] = [out.right - out.left, out.bottom - out.top];
  const box = ({ left, top, right, bottom }) => [(left - out.left) * z, (top - out.top) * z, (right - left) * z, (bottom - top) * z];
  const source = pixels(body, zoom > z);
  const lies = lying(margin, zoom, z);
  if (!body.key) {
    // Only the pixels round the parts change from one moment to the next. The rest is drawn once.
    body.key = true;
    for (const layer of [body, backing].filter(Boolean)) {
      layer.ctx = makeCanvas(W * z, H * z, true);
      layer.ctx.drawImage(layer.image, (-margin - out.left) * z, (-margin - out.top) * z, w * z, h * z);
    }
    body.patch = new ImageData((area.right - area.left) * z, (area.bottom - area.top) * z);
    // An eye in the middle of a face can't change the outline.
    const { data } = body.ctx.getImageData(...box(area));
    body.inner = !cut.cuts.length;
    for (let i = 3; body.inner && i < data.length; i += 4) if (data[i] < 255) body.inner = false;
    // What stays where it is, without the parts that were cut out of it.
    const stays = (n, r, g, b) => !(cut.shapes?.(n, r, g, b) ?? cut.owner[n] >= 0);
    const rest = cutLayer(source, lies, area, grid, scale, stays);
    body.rest = new ImageData(body.patch.width, body.patch.height);
    if (cut.cuts.length) drape(rest, rest.at, body.rest, [area.left, area.top, z], area, (x, y, o) => { o[0] = 0; o[1] = 0; }, 64);
    else body.rest.data.set(data);
    body.soften = soft && cutLayer(source, lies, soft, grid, scale, stays);
    if (soft) {
      const [x0, x1] = [(soft.left - area.left) * z * 4, (soft.right - area.left) * z * 4];
      for (let y = (soft.top - area.top) * z; y < (soft.bottom - area.top) * z; y++) body.rest.data.fill(0, y * body.rest.width * 4 + x0, y * body.rest.width * 4 + x1);
    }
    body.pieces = cut.cuts.map(({ i, mine }) => {
      const rect = rectOf(doing[i].shape.box, grid.cell * 2 * scale + 2);
      return { i, rect, ...cutLayer(source, lies, rect, grid, scale, (n, r, g, b) => (cut.shapes(n, r, g, b) ?? mine[n])) };
    });
  }
  const { patch } = body;
  patch.data.set(body.rest.data);
  const lay = (from, rect, layer) => drape(from, from.at, patch, [area.left, area.top, z], rect, (x, y, o) => { displace(doing, grid, layer, x / scale, y / scale, o); o[0] *= scale; o[1] *= scale; });
  if (soft) lay(body.soften, soft, -1);
  for (const piece of body.pieces) lay(piece, piece.rect, piece.i);
  const [ax, ay] = box(area);
  body.ctx.putImageData(patch, ax, ay);
  if (backing && !body.inner) {
    // The outline is traced again, so it stays just as wide however far something is pulled.
    const [bx, by, bw, bh] = box(around);
    const distance = distanceField(alphaOf(body.ctx.getImageData(bx, by, bw, bh).data), bw, bh, { faintest: 0.1, within: outline * z + 2 });
    const [nx, ny, nw, nh] = box(near);
    const rim = (backing.patch?.width === nw && backing.patch.height === nh) ? backing.patch : (backing.patch = new ImageData(nw, nh));
    const [red, green, blue] = hexToRgb(outlineColor);
    const far = outline * z + 0.5;
    for (let y = 0, o = 0; y < nh; y++) {
      let from = (y + ny - by) * bw + nx - bx;
      for (let x = 0; x < nw; x++, o += 4, from++) {
        const a = far - distance[from];
        rim.data[o] = red; rim.data[o + 1] = green; rim.data[o + 2] = blue;
        rim.data[o + 3] = a >= 1 ? 255 : a <= 0 ? 0 : a * 255;
      }
    }
    backing.ctx.putImageData(rim, nx, ny);
  }
  const whole = layer => layer && { image: layer.ctx.canvas, x: out.left, y: out.top, w: W, h: H };
  return { body: whole(body), backing: whole(backing) };
}

/** An item with a ripple running through it. */
function rippled(layer, { margin, w, h }, zoom, z, t) {
  const swing = Math.min(h * 0.16, w * 0.07);
  const air = Math.ceil(swing);
  const [iw, ih] = [layer.image.width / zoom, layer.image.height / zoom];
  layer.ripple ??= makeCanvas(iw * z, (ih + air * 2) * z);
  layer.patch ??= new ImageData(layer.ripple.canvas.width, layer.ripple.canvas.height);
  bend(pixels(layer, zoom > z), lying(margin, zoom, z), layer.patch, [-margin, -margin - air, z], (x, y, p) => { p[0] = x; p[1] = y - swing * Math.sin(TAU * ((1.2 * x) / w - t)); });
  layer.ripple.putImageData(layer.patch, 0, 0);
  return { image: layer.ripple.canvas, x: -margin, y: -margin - air, w: iw, h: ih + air * 2 };
}

/** The map of one picture of a sticker. */
export function puppetGrid(puppet, art = 0) {
  const { size: { w, h }, scale, zoom, margin } = puppet;
  const { image } = puppet.bodies[art].body;
  return ((puppet.grids ??= [])[art] ??= gridOf(image, w, h, [-margin / scale, -margin / scale, image.width / zoom / scale, image.height / zoom / scale]));
}

/** The map a part was painted on: the first picture that has some artwork under the paint. Usually there's only one. */
export function gridFor(puppet, { strokes }) {
  const art = puppet.bodies.findIndex((_, i) => shapeOf(puppetGrid(puppet, i), strokes));
  return art < 0 ? null : puppetGrid(puppet, art);
}

/**
 * Draws the sticker at one moment.
 * @param puppet  { width, height, x, y, scale, margin, zoom, bodies, items, parts, look }, where the artwork's corner goes to (x, y) on the sheet.
 *                bodies has { body, backing } for each picture of the artwork. Every item has the same, with { places, margin, w, h, how, at, behind }.
 * @param now     { art, pose, beat, held, turn }: which picture, the pose of the whole sticker, the clock,
 *                the item in someone's hand, and how far round a rainbow outline is
 */
export function drawPuppet(ctx, puppet, { art = 0, pose: whole = IDENTITY, beat, held = null, turn = 0, clip = null, fine = false }) {
  const { x, y, scale, zoom, look, size } = puppet;
  const grid = puppet.parts.length ? puppetGrid(puppet, art) : null;
  const doing = grid ? momentOf(puppet.parts, grid, beat) : [];
  const move = grid && mover(doing, grid);
  const z = fine ? zoom : 1;
  const { width, height } = ctx.canvas;
  const outline = [];
  const inside = [];
  const seats = puppet.items.map(item => {
    const place = item.places[art];
    if (!place) return null;
    const own = place.w * scale;
    const matrix = both([scale, 0, 0, scale, 0, 0], seatOf(item, place, move, beat, held === item.id));
    const grown = own / item.w / scale; // it may have been resized since it was drawn
    const seat = [matrix[0] * grown, matrix[1] * grown, matrix[2] * grown, matrix[3] * grown, matrix[4], matrix[5]];
    const ripple = held !== item.id && ITEM_MOVES[item.how]?.ripple;
    const layer = l => (ripple ? rippled(l, item, zoom, z, ripple(beat(ITEM_MOVES[item.how].seconds, item.since))) : { image: l.image, x: -item.margin, y: -item.margin, w: l.image.width / zoom, h: l.image.height / zoom });
    return { item, seat, layer };
  }).filter(Boolean);
  const artwork = bent(puppet.bodies[art], puppet, grid, doing, z);
  const put = (list, from, matrix) => list.push({ ...from, matrix });
  if (artwork.backing) put(outline, artwork.backing, IDENTITY);
  for (const { item, seat, layer } of seats) if (item.backing) put(outline, layer(item.backing), seat);
  for (const { item, seat, layer } of seats) if (item.behind) put(inside, layer(item.body), seat);
  put(inside, artwork.body, IDENTITY);
  for (const { item, seat, layer } of seats) if (!item.behind) put(inside, layer(item.body), seat);

  const paint = (to, list) => {
    for (const { image, matrix, x: ix, y: iy, w, h } of list) {
      to.setTransform(...both([1, 0, 0, 1, puppet.offset ?? 0, puppet.offset ?? 0], both(whole, both([1, 0, 0, 1, x, y], matrix))));
      to.drawImage(image, ix, iy, w, h);
    }
    to.setTransform(1, 0, 0, 1, 0, 0);
  };
  const fresh = name => {
    const sheet = (puppet[name] ??= makeCanvas(width, height));
    sheet.clearRect(0, 0, width, height);
    return sheet;
  };
  let sheet = fresh('sheet');
  paint(sheet, outline);
  if (look.rainbow && outline.length) sheet = joined({ body: fresh('blank').canvas, backing: sheet.canvas }, true, turn).getContext('2d');
  paint(sheet, inside);
  ctx.save();
  if (clip) { ctx.beginPath(); ctx.rect(...clip); ctx.clip(); }
  if (look.shadow) castShadow(ctx);
  ctx.drawImage(sheet.canvas, 0, 0);
  ctx.restore();
}

/**
 * Centres a spot on whatever stands out there, such as an eye, so that tapping near it is good enough.
 * @returns { x, y, r } as shares of the artwork, or null if nothing stands out
 */
export function centreOn(puppet, part) {
  const { size: { w, h }, scale, zoom, margin } = puppet;
  const { data, width, height } = pixels(puppet.bodies[0].body);
  const at = (x, y) => (Math.min(height - 1, Math.max(0, Math.round((y * scale + margin) * zoom))) * width + Math.min(width - 1, Math.max(0, Math.round((x * scale + margin) * zoom)))) * 4;
  const u = span(w, h);
  let [cx, cy, r] = [part.x * w, part.y * h, Math.min(part.r, 0.13) * u];
  const middle = list => list.sort((a, b) => a - b)[list.length >> 1];
  for (let round = 0; round < 4; round++) {
    // What's all around it is the skin. Whatever has another colour is the eye.
    const ring = Array.from({ length: 48 }, (_, i) => at(cx + r * Math.cos((i / 48) * TAU), cy + r * Math.sin((i / 48) * TAU)));
    const skin = [0, 1, 2, 3].map(c => middle(ring.map(i => data[i + c])));
    let [mass, sx, sy, sxx, syy] = [0, 0, 0, 0, 0];
    const step = r / 24;
    for (let y = -r; y <= r; y += step) {
      for (let x = -r; x <= r; x += step) {
        const far = (x * x + y * y) / (r * r);
        if (far > 1) continue;
        const i = at(cx + x, cy + y);
        const other = Math.abs(data[i] - skin[0]) + Math.abs(data[i + 1] - skin[1]) + Math.abs(data[i + 2] - skin[2]) + Math.abs(data[i + 3] - skin[3]);
        if (other < 90) continue;
        const m = 1 - far * 0.8; // what's nearer counts for more
        mass += m; sx += m * x; sy += m * y; sxx += m * x * x; syy += m * y * y;
      }
    }
    if (mass < 12) return null;
    const [mx, my] = [sx / mass, sy / mass];
    const half = 2 * Math.sqrt(Math.max(sxx / mass - mx * mx, syy / mass - my * my)); // half the size of an even oval
    cx += mx; cy += my;
    r = Math.min(0.2 * u, Math.max(0.03 * u, half * 1.9));
  }
  return { x: cx / w, y: cy / h, r: r / u };
}
