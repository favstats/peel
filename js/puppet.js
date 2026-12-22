// A sticker whose parts move by themselves: spots of the artwork that bend, and accessories and words with a movement of their own.
// The page draws it live while someone is trying things out, and the worker draws the same thing for the file.
import { makeCanvas, alphaOf, distanceField } from './raster.js';
import { bend, shove, whence, FOLDS } from './bend.js';
import { joined, castShadow, hexToRgb } from './sticker.js';

const TAU = Math.PI * 2;
const wave = t => Math.sin(t * TAU);
const swell = t => 0.5 - 0.5 * Math.cos(t * TAU);
const bump = (t, from, to) => (t > from && t < to ? Math.sin((Math.PI * (t - from)) / (to - from)) ** 2 : 0);

/**
 * How one spot of the artwork can move. `seconds` is one round at normal speed, and every round begins at rest.
 * With `pulled`, the spot goes the way it was pulled, and that's the moment it's all the way there.
 * `from` is where to begin when showing someone what they just picked.
 */
export const PART_MOVES = {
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
  twist: { name: 'Twist', seconds: 1.2, at: t => ({ twist: 0.6 * wave(t) }) },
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

export const isLocal = ({ parts = [], items = [] }) => parts.some(p => p.how in PART_MOVES) || items.some(i => i.how in ITEM_MOVES);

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

/** A spot in units of the artwork. It takes more along the further it's pulled, or the picture would fold. */
export function spotOf({ x, y, r, dx, dy }, w, h) {
  const u = span(w, h);
  return { cx: x * w, cy: y * h, r: Math.max(r, Math.hypot(dx, dy) / FOLDS) * u, dx: dx * u, dy: dy * u };
}

/** What every spot is doing at one moment. `beat(seconds)` says how far along a round of that length is, 0 to 1. */
export function spotsAt(parts, w, h, beat) {
  return parts.flatMap(part => {
    const move = PART_MOVES[part.how];
    if (!move && !part.pulling) return [];
    const { cx, cy, r, dx, dy } = spotOf(part, w, h);
    const { pull = 0, ...rest } = part.pulling ? { pull: 1 } : move.at(beat(move.seconds, part.since));
    return [{ cx, cy, r, dx: dx * pull, dy: dy * pull, ...rest }];
  });
}

/** Where an item is at one moment, as a matrix from its own box (corner at 0, 0) to the artwork. */
export function seatOf(item, place, spots, beat, held = false) {
  const { x, y, w, h, turn } = place;
  const along = [0, 0];
  shove(spots, x, y, along); // things worn on a part that moves go along with it
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const seat = [cos, sin, -sin, cos, x + along[0] - (cos * w - sin * h) / 2, y + along[1] - (sin * w + cos * h) / 2];
  const move = !held && ITEM_MOVES[item.how];
  return move ? both(seat, pose(move.at(beat(move.seconds, item.since), item), move.pivot ?? PIVOTS[item.at] ?? [0.5, 0.5], w, h)) : seat;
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

/** The artwork with its spots bent, `z` pixels per unit. Returns { body, backing }, each an { image, x, y, w, h } with its place on the sheet. */
function bent({ body, backing }, puppet, spots, z) {
  const { margin, zoom, scale, look: { outline, outlineColor } } = puppet;
  const [w, h] = [body.image.width / zoom, body.image.height / zoom];
  const place = image => ({ image, x: -margin, y: -margin, w, h });
  if (!spots.length) return { body: place(body.image), backing: backing && place(backing.image) };
  const scaled = spots.map(s => ({ ...s, cx: s.cx * scale, cy: s.cy * scale, r: s.r * scale, dx: s.dx * scale, dy: s.dy * scale }));
  const area = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const { cx, cy, r } of scaled) {
    area.left = Math.min(area.left, Math.floor(cx - r)); area.right = Math.max(area.right, Math.ceil(cx + r));
    area.top = Math.min(area.top, Math.floor(cy - r)); area.bottom = Math.max(area.bottom, Math.ceil(cy + r));
  }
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
  const key = JSON.stringify([area, z]);
  if (body.key !== key) {
    // Only the pixels round the spots change from one moment to the next. The rest is drawn once.
    body.key = key;
    for (const layer of [body, backing].filter(Boolean)) {
      layer.ctx = makeCanvas(W * z, H * z, true);
      layer.ctx.drawImage(layer.image, (-margin - out.left) * z, (-margin - out.top) * z, w * z, h * z);
    }
    body.patch = new ImageData((area.right - area.left) * z, (area.bottom - area.top) * z);
    // An eye in the middle of a face can't change the outline.
    const { data } = body.ctx.getImageData(...box(area));
    body.inner = true;
    for (let i = 3; i < data.length; i += 4) if (data[i] < 255) { body.inner = false; break; }
  }
  const smallest = Math.min(...scaled.map(s => s.r));
  bend(pixels(body, zoom > z), lying(margin, zoom, z), body.patch, [area.left, area.top, z], (x, y, p) => whence(scaled, x, y, p), Math.min(6, Math.max(2, smallest / 14)));
  const [ax, ay] = box(area);
  body.ctx.putImageData(body.patch, ax, ay);
  if (backing && !body.inner) {
    // The outline is traced again, so it stays just as wide however far something is pulled.
    const [bx, by, bw, bh] = box(around);
    const distance = distanceField(alphaOf(body.ctx.getImageData(bx, by, bw, bh).data), bw, bh, { faintest: 0.1 });
    const [nx, ny, nw, nh] = box(near);
    const patch = (backing.patch?.width === nw && backing.patch.height === nh) ? backing.patch : (backing.patch = new ImageData(nw, nh));
    const [red, green, blue] = hexToRgb(outlineColor);
    const far = outline * z + 0.5;
    for (let y = 0, o = 0; y < nh; y++) {
      let from = (y + ny - by) * bw + nx - bx;
      for (let x = 0; x < nw; x++, o += 4, from++) {
        const a = far - distance[from];
        patch.data[o] = red; patch.data[o + 1] = green; patch.data[o + 2] = blue;
        patch.data[o + 3] = a >= 1 ? 255 : a <= 0 ? 0 : a * 255;
      }
    }
    backing.ctx.putImageData(patch, nx, ny);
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

/**
 * Draws the sticker at one moment.
 * @param puppet  { width, height, x, y, scale, margin, zoom, bodies, items, parts, look }, where the artwork's corner goes to (x, y) on the sheet.
 *                bodies has { body, backing } for each picture of the artwork. Every item has the same, with { places, margin, w, h, how, at, behind }.
 * @param now     { art, pose, beat, held, turn }: which picture, the pose of the whole sticker, the clock,
 *                the item in someone's hand, and how far round a rainbow outline is
 */
export function drawPuppet(ctx, puppet, { art = 0, pose: whole = IDENTITY, beat, held = null, turn = 0, clip = null, fine = false }) {
  const { x, y, scale, zoom, look, size } = puppet;
  const spots = spotsAt(puppet.parts, size.w, size.h, beat);
  const z = fine ? zoom : 1;
  const { width, height } = ctx.canvas;
  const outline = [];
  const inside = [];
  const seats = puppet.items.map(item => {
    const place = item.places[art];
    if (!place) return null;
    const own = place.w * scale;
    const matrix = both([scale, 0, 0, scale, 0, 0], seatOf(item, place, spots, beat, held === item.id));
    const grown = own / item.w / scale; // it may have been resized since it was drawn
    const seat = [matrix[0] * grown, matrix[1] * grown, matrix[2] * grown, matrix[3] * grown, matrix[4], matrix[5]];
    const ripple = held !== item.id && ITEM_MOVES[item.how]?.ripple;
    const layer = l => (ripple ? rippled(l, item, zoom, z, ripple(beat(ITEM_MOVES[item.how].seconds, item.since))) : { image: l.image, x: -item.margin, y: -item.margin, w: l.image.width / zoom, h: l.image.height / zoom });
    return { item, seat, layer };
  }).filter(Boolean);
  const artwork = bent(puppet.bodies[art], puppet, spots, z);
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
