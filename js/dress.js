// Puts accessories and lettering on artwork. Each goes somewhere sensible by itself, and can be moved from there.
import { makeCanvas, alphaBounds } from './raster.js';
import { craft } from './craft.js';
import { ITEMS } from './accessories.js';
import { lettering } from './lettering.js';

/**
 * An item is { id, kind, dx, dy, scale, turn, how }, plus `text` and `colour` for lettering. `how` is its own movement, see puppet.js.
 * dx and dy say how far it was moved from its own spot, in head widths, so it still follows a head that moves.
 */

/** Measures the shape: where its top is at any point, its middle, and how wide it usually is. */
function headOf(canvas) {
  const { width: w, height: h } = canvas;
  const { data } = canvas.getContext('2d').getImageData(0, 0, w, h);
  const tops = new Float32Array(w).fill(h);
  const rows = [];
  let [sumX, sumY, mass, upperX, upper] = [0, 0, 0, 0, 0];
  let first = h;
  for (let y = 0; y < h; y++) {
    let row = 0;
    let across = 0;
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] < 128) continue;
      if (first === h) first = y;
      if (tops[x] === h) tops[x] = y;
      across += x;
      row++;
    }
    if (!row) continue;
    rows.push(row);
    sumX += across; sumY += row * y; mass += row;
    if (y < first + (h - first) * 0.5) { upperX += across; upper += row; }
  }
  if (!mass) return null;
  /** Typical top around a point, so a hair, an ear or a stem doesn't lift the hat. */
  const topAt = (at, reach) => {
    const near = [];
    for (let x = Math.max(0, Math.round(at - reach)); x <= Math.min(w - 1, at + reach); x++) if (tops[x] < h) near.push(tops[x]);
    return near.length ? near.sort((a, b) => a - b)[near.length >> 1] : null;
  };
  rows.sort((a, b) => a - b);
  const across = rows[Math.floor(rows.length * 0.6)];
  // Something about as wide as it is high is usually all face. Something tall has its head at the top.
  const face = Math.max(0, Math.min(1, (1.75 - rows.length / across) / 0.4));
  return { x: upperX / upper, topAt, across, face, middle: [sumX / mass, sumY / mass] };
}

const blend = (a, b, t) => a + (b - a) * t;
/** How large 1 unit is on this artwork. */
const unitFor = (head, w, h) => blend(Math.min(h * 0.55, head.across * Math.min(0.95, 0.55 + (0.14 * h) / w)), head.across * 0.72, head.face);

/** Where a kind of accessory goes by itself: a point, a lean, and how large a unit is there. */
function spotFor(at, head, size, w, h) {
  const top = head.topAt(head.x, size * 0.36) ?? 0;
  const rest = h - top;
  const [mx, my] = head.middle;
  const leanAt = x => {
    const before = head.topAt(x - size * 0.35, size * 0.12);
    const after = head.topAt(x + size * 0.35, size * 0.12);
    return before === null || after === null ? 0 : Math.max(-0.4, Math.min(0.4, Math.atan2(after - before, size * 0.7)));
  };
  const eyes = { x: blend(head.x, mx, head.face), y: blend(top + Math.min(size * 0.55, rest * 0.42), my + rest * 0.005, head.face), lean: 0 };
  switch (at) {
    case 'head': return { x: blend(head.x, mx, head.face * 0.7), y: top + size * 0.05, lean: leanAt(head.x) * 0.5 - 0.05, unit: size };
    case 'side': {
      const x = eyes.x + size * 0.38;
      return { x, y: (head.topAt(x, size * 0.12) ?? top) + size * 0.08, lean: leanAt(x) * 0.5 + 0.12, unit: size * 0.75 };
    }
    case 'face': return { ...eyes, unit: size };
    case 'mouth': return { ...eyes, y: eyes.y + size * 0.22, unit: size * 0.75 };
    case 'cheek': return { x: eyes.x + size * 0.42, y: eyes.y + size * 0.28, lean: 0, unit: size * 0.85 };
    case 'neck': return { x: eyes.x, y: blend(top + Math.min(size * 1.15, rest * 0.8), top + rest * 0.82, head.face), lean: 0, unit: size };
    case 'back': return { x: mx, y: my - rest * 0.04, lean: 0, unit: Math.max(size, w * 0.72) };
    case 'beside': return { x: w * 0.93, y: top + rest * 0.1, lean: 0.08, unit: size * 0.75 };
    default: return { x: w / 2, y: h * 0.8, lean: -0.04, unit: Math.min(w, h * 1.1) }; // lettering
  }
}

/** Cuts away the empty edges, so that the frame round an item fits it. */
function trim({ canvas, box }, k) {
  const { width: w, height: h } = canvas;
  const b = alphaBounds(canvas.getContext('2d').getImageData(0, 0, w, h).data, w, h);
  if (!b) return { canvas, box };
  const out = makeCanvas(b.right - b.left, b.bottom - b.top);
  out.drawImage(canvas, -b.left, -b.top);
  return { canvas: out.canvas, box: { left: box.left + b.left / k, top: box.top + b.top / k, right: box.left + b.right / k, bottom: box.top + b.bottom / k } };
}

const made = new Map();
/** The finished drawing, kept so that moving something doesn't mean drawing it again. */
function pieceFor(item, style, edge, size) {
  const k = [64, 128, 256, 512].find(n => n >= size * 0.8) ?? 512;
  const key = JSON.stringify([item.kind, item.text, item.colour, item.text ? edge : 0, style, k]);
  if (!made.has(key)) {
    if (made.size > 40) made.delete(made.keys().next().value);
    made.set(key, trim(craft(item.kind === 'text' ? lettering(item.text, item.colour, edge) : ITEMS[item.kind].parts, style, k), k));
  }
  return { ...made.get(key), k };
}

const isBehind = item => !!ITEMS[item.kind]?.behind;
const known = item => (item.kind === 'text' ? !!item.text?.trim() : item.kind in ITEMS);

function draw(ctx, { piece, place }) {
  ctx.save();
  ctx.translate(place.x, place.y);
  ctx.rotate(place.turn);
  ctx.drawImage(piece.canvas, -place.w / 2, -place.h / 2, place.w, place.h);
  ctx.restore();
}

const FINE = 640;
/** Small artwork is enlarged first, or everything it wears would come out as blurry as the artwork itself. */
function roomyEnough(arts) {
  const { width: w, height: h } = arts[0];
  const by = FINE / Math.max(w, h);
  if (by < 1.1) return arts;
  return arts.map(art => {
    const ctx = makeCanvas(w * by, h * by, true);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(art, 0, 0, ctx.canvas.width, ctx.canvas.height);
    return ctx.canvas;
  });
}

/**
 * Decides where everything goes on every picture of the artwork.
 * @returns { arts, worn } where worn[picture] lists { item, piece, place, behind }, and place is { id, x, y, w, h, turn, unit } in pixels of the artwork
 */
export function arrangeItems(arts, { items = [], style = 'glossy', outlineColor = '#ffffff' }) {
  const wanted = items.filter(known);
  const nothing = () => ({ arts, worn: arts.map(() => []) });
  if (!wanted.length) return nothing();
  arts = roomyEnough(arts);
  const { width: w, height: h } = arts[0];
  const heads = arts.map(headOf);
  const model = heads.find(Boolean);
  if (!model) return nothing();
  const size = unitFor(model, w, h);
  const worn = heads.map(head => (head ? wanted : []).map(item => {
    const spot = spotFor(ITEMS[item.kind]?.at, head, size, w, h);
    const piece = pieceFor(item, style, outlineColor, spot.unit * item.scale);
    const { box } = piece;
    // Words hang from their top edge, so that more lines don't climb up the face.
    const [cx, cy] = [((box.left + box.right) / 2) * spot.unit, (item.kind === 'text' ? (box.bottom - box.top) / 2 : (box.top + box.bottom) / 2) * spot.unit];
    const [cos, sin] = [Math.cos(spot.lean), Math.sin(spot.lean)];
    const across = spot.unit * item.scale;
    // It can be put beside the artwork, but not so far away that the artwork ends up tiny.
    const within = (v, most) => Math.min(most + size * 0.45, Math.max(-size * 0.45, v));
    const place = {
      id: item.id, unit: spot.unit, turn: spot.lean + item.turn,
      x: within(spot.x + cx * cos - cy * sin + item.dx * spot.unit, w), y: within(spot.y + cx * sin + cy * cos + item.dy * spot.unit, h),
      w: (box.right - box.left) * across, h: (box.bottom - box.top) * across,
    };
    return { item, piece, place, behind: isBehind(item) };
  }));
  return { arts, worn };
}

/**
 * Dresses every frame. All frames stay the same size, with room added where needed.
 * @returns { arts, places, seat } where places[frame] lists where items are in pixels of the new artwork, and seat where the old artwork is on it
 */
export function dress(bare, options) {
  const { arts, worn } = arrangeItems(bare, options);
  const { width: w, height: h } = arts[0];
  if (!worn.some(list => list.length)) return { arts, places: worn, seat: { x: 0, y: 0, w, h } };
  const room = { left: 0, top: 0, right: w, bottom: h };
  for (const { place: { x, y, w: pw, h: ph, turn } } of worn.flat()) {
    const [rx, ry] = [(Math.abs(Math.cos(turn)) * pw + Math.abs(Math.sin(turn)) * ph) / 2, (Math.abs(Math.sin(turn)) * pw + Math.abs(Math.cos(turn)) * ph) / 2];
    room.left = Math.min(room.left, x - rx); room.right = Math.max(room.right, x + rx);
    room.top = Math.min(room.top, y - ry); room.bottom = Math.max(room.bottom, y + ry);
  }
  const [left, top] = [Math.ceil(-room.left), Math.ceil(-room.top)];
  const [W, H] = [left + Math.ceil(room.right), top + Math.ceil(room.bottom)];
  const compose = i => {
    const ctx = makeCanvas(W, H, true);
    const put = back => worn[i].forEach(one => { if (one.behind === back) draw(ctx, one); });
    ctx.translate(left, top);
    put(true);
    ctx.drawImage(arts[i], 0, 0);
    put(false);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return ctx;
  };
  // Trim the empty corners of turned pieces, going by all frames and everything worn.
  const area = { left: W, top: H, right: 0, bottom: 0 };
  const full = arts.map((_, i) => compose(i));
  for (const ctx of full) {
    const b = alphaBounds(ctx.getImageData(0, 0, W, H).data, W, H);
    if (!b) continue;
    area.left = Math.min(area.left, b.left); area.right = Math.max(area.right, b.right);
    area.top = Math.min(area.top, b.top); area.bottom = Math.max(area.bottom, b.bottom);
  }
  const trimmed = full.map(ctx => {
    const out = makeCanvas(area.right - area.left, area.bottom - area.top, true);
    out.drawImage(ctx.canvas, -area.left, -area.top);
    return out.canvas;
  });
  const places = worn.map(list => list.map(({ place }) => ({ ...place, x: place.x + left - area.left, y: place.y + top - area.top })));
  return { arts: trimmed, places, seat: { x: left - area.left, y: top - area.top, w, h } };
}
