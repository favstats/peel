import { zip } from './zip.js';
import { TARGETS } from './targets.js';
import { arrange, numbered } from './order.js';
import { makeSortable } from './drag.js';
import { makeHands } from './hands.js';
import { makeLive, partThing, stretchOver, PAD } from './live.js';
import { PART_MOVES, ITEM_MOVES, isLocal, centreOn, span, tidyPath, puppetGrid, gridFor } from './puppet.js';
import { shapeOf } from './shape.js';
import { colourOf, drawMark, drawWay, wayOf } from './marks.js';
import { craft, STYLES } from './craft.js';
import { ITEMS, THEMES } from './accessories.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

// ---------- Workers ----------

const POOL = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
const workers = [];
let nextCall = 1;
const waiting = new Map();

function makeWorker() {
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  const entry = { worker, load: 0 };
  worker.onmessage = ({ data }) => {
    const job = waiting.get(data.call);
    waiting.delete(data.call);
    if (!job) return;
    data.error ? job.reject(new Error(data.error)) : job.resolve(data.result);
  };
  worker.onerror = () => {
    for (const [call, job] of waiting) if (job.entry === entry) { waiting.delete(call); job.reject(new Error('Your browser stopped the image processor. Reload the page and try again.')); }
  };
  workers.push(entry);
  return entry;
}

function leastBusy() {
  const best = workers.reduce((a, b) => (!a || b.load < a.load ? b : a), null);
  return !best || (best.load > 0 && workers.length < POOL) ? makeWorker() : best;
}

function call(entry, type, payload = {}, transfer = []) {
  return new Promise((resolve, reject) => {
    const id = nextCall++;
    waiting.set(id, { resolve, reject, entry });
    entry.worker.postMessage({ call: id, type, ...payload }, transfer);
  });
}

// ---------- State ----------

const DEFAULTS = { outline: 8, outlineColor: '#ffffff', shadow: true, clean: false, target: 'telegram', movement: '', speed: 0, style: 'glossy', theme: 'party', paper: 'blue' };
const options = { ...DEFAULTS };
try { Object.assign(options, JSON.parse(localStorage.getItem('peel') || '{}')); } catch { /* storage is blocked or damaged */ }
if (!(options.target in TARGETS)) options.target = DEFAULTS.target;
if (!(options.theme in THEMES)) options.theme = DEFAULTS.theme;
if (!STYLES.includes(options.style)) options.style = DEFAULTS.style;

const docs = [];
let nextDoc = 1;
let selected = null; // { doc, root }
let abilities = {}; // which kinds of moving files this browser can write
let current = null; // latest finished render of the selected sticker

const stickersOf = doc => (doc.mode === 'whole' ? [{ doc, root: null }] : doc.roots.filter(id => doc.visible.split.has(id)).map(root => ({ doc, root })));
const keyOf = ({ doc, root }) => `${doc.id}:${root}`;
let order = []; // keys of the stickers, once someone has moved one
const allStickers = () => arrange(docs.flatMap(stickersOf), keyOf, order);
const same = (a, b) => !!a && !!b && a.doc === b.doc && a.root === b.root;
const goal = () => TARGETS[options.target];
const canMove = () => abilities[goal().moving.as] !== false;
const request = ({ doc, root }) => {
  const { outline, outlineColor, shadow, clean, style, target } = options;
  const { items, parts, extras, tint } = lookOf({ doc, root });
  return { doc: doc.id, root, visible: [...doc.visible[doc.mode]], target, options: { outline, outlineColor: tint ?? outlineColor, shadow, clean, style, cutout: doc.cutout, items: items.map(({ off, ...item }) => (off ? { ...item, how: '' } : item)), parts: parts.filter(p => p.how && !p.off), extras } };
};
const signature = s => JSON.stringify(request(s));

/** How one sticker moves and dresses up. Each has its own, and starts out like its file's. */
function lookOf({ doc, root }) {
  if (!doc.looks.has(root)) doc.looks.set(root, structuredClone(doc.look));
  return doc.looks.get(root);
}

/** Playing frames, or flipping through layers, needs a file that has them. */
const canPlay = ({ doc, root }, kind) => ({ timeline: doc.frames > 1, flipbook: doc.flipbooks[root] > 1 }[kind] ?? true);

/** How a sticker moves, or null when it stays still. */
function motionOf(sticker) {
  const { motion: { kind, speed }, extras, ...look } = lookOf(sticker);
  if (!kind || !canMove() || (kind === 'hold' && !extras.length && !isLocal(look)) || !canPlay(sticker, kind)) return null;
  return { kind, speed };
}
const fullRequest = s => ({ ...request(s), motion: motionOf(s) });
const fullSignature = s => JSON.stringify(fullRequest(s));

const baseName = doc => doc.name.replace(/\.(ps[db]|png|jpe?g|webp|gif|avif|heic)$/i, '');

function fileName({ doc, root }, ext) {
  const base = baseName(doc);
  const name = root === null ? base : `${base} ${doc.names.get(root)}`;
  return `${name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'sticker'}.${ext}`;
}

function say(text) {
  const message = el('p', { className: 'message' }, text);
  message.append(el('button', { type: 'button', textContent: 'Dismiss', onclick: () => message.remove() }));
  $('messages').append(message);
}

// ---------- Opening files ----------

async function openFiles(files) {
  const list = [...files];
  if (!list.length) return;
  $('start').hidden = true;
  $('work').hidden = false;
  $('add').hidden = false;
  $('controls').inert = !selected; // nothing to change until the first file is ready
  if (!selected) showPlaceholder(list.length > 1 ? `Opening ${list.length} files…` : `Opening ${list[0].name}…`);
  // Show the first new file that's ready, unless the person has already picked something else.
  const before = selected;
  let shown = false;
  await Promise.all(list.map(file => openFile(file, doc => {
    if (shown || selected !== before) { drawTray(); return drawScope(); }
    shown = true;
    select(stickersOf(doc)[0]);
  })));
  if (!docs.length) reset();
}

async function openFile(file, ready) {
  const entry = leastBusy();
  entry.load += file.size;
  const doc = { id: nextDoc++, name: file.name, entry, size: file.size };
  try {
    const buffer = await file.arrayBuffer();
    const info = await call(entry, 'open', { doc: doc.id, buffer }, [buffer]);
    doc.tree = info.tree;
    doc.roots = info.roots;
    doc.mode = info.mode;
    doc.visible = { whole: new Set(info.visible.whole), split: new Set(info.visible.split) };
    doc.hiddenBackgrounds = info.hiddenBackgrounds;
    doc.frames = info.frames;
    doc.flipbooks = info.flipbooks ?? {};
    doc.picture = info.picture;
    doc.cutout = true;
    abilities = info.abilities;
    // Files with frames of their own play those. Others start with the movement chosen last time.
    const motion = info.frames > 1 ? { kind: 'timeline', speed: 0 } : { kind: options.movement, speed: options.speed };
    doc.look = { motion, items: [], parts: [], extras: [], tint: null, beforeParty: null };
    doc.looks = new Map(); // by sticker
    doc.names = new Map();
    const collect = nodes => nodes.forEach(n => { doc.names.set(n.id, n.name); n.children && collect(n.children); });
    collect(doc.tree);
    docs.push(doc);
    docs.sort((a, b) => a.id - b.id);
    ready(doc);
  } catch (error) {
    entry.load -= file.size;
    say(`${file.name} didn’t open. ${friendly(error, /\.ps[db]$/i.test(file.name))}`);
  }
}

function friendly({ message }, photoshop = selected?.doc.picture === false) {
  if (/Color mode not supported/i.test(message)) return 'Its colour mode isn’t supported. In Photoshop choose Image > Mode > RGB Color, save, and try again.';
  if (/memory|allocation|too large/i.test(message)) return 'It’s too large for this browser. Shrink the picture and try again.';
  if (/^(This|Your|Its) /.test(message)) return message;
  return photoshop ? 'The file may be damaged. Open it in Photoshop, save a copy, and try that.' : 'The file may be damaged. Save it again as a PNG and try that.';
}

function closeDoc(doc) {
  docs.splice(docs.indexOf(doc), 1);
  doc.entry.load -= doc.size;
  call(doc.entry, 'close', { doc: doc.id });
  if (!docs.length) return reset();
  settled();
  if (selected?.doc === doc) select(allStickers()[0] ?? { doc: docs[0], root: null });
  else { drawTray(); drawScope(); }
}

function reset() {
  selected = current = null;
  order = [];
  editing = null;
  settled();
  player.stop();
  live.hide();
  stock = { key: null };
  drawMoves();
  $('start').hidden = false;
  $('work').hidden = true;
  $('add').hidden = true;
}

// ---------- Preview: large, and at the size it has in a chat ----------

const minis = [...document.querySelectorAll('.mini')];
const scratch = [document.createElement('canvas'), document.createElement('canvas')];

/** Shrinks in halves, so fine lines survive in browsers that skip pixels. */
function paintSmall(canvas, bitmap) {
  let source = bitmap;
  let [w, h] = [bitmap.width, bitmap.height];
  for (let i = 0; w > canvas.width * 2; i++) {
    const step = scratch[i % 2];
    const [sw, sh] = [w, h];
    w = Math.ceil(w / 2);
    h = Math.ceil(h / 2);
    step.width = w; // also clears it
    step.height = h;
    step.getContext('2d').drawImage(source, 0, 0, sw, sh, 0, 0, w, h);
    source = step;
  }
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, w, h, 0, 0, canvas.width, canvas.height);
}

function paint(bitmap) {
  const canvas = $('preview');
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0);
  minis.forEach(mini => { if (mini.offsetParent) paintSmall(mini, bitmap); });
}

/** Typical sizes on a phone, in CSS pixels. Emoji appear large on their own and small in a line of text. */
const CHAT_SIZE = { telegram: 170, 'telegram-emoji': 96, whatsapp: 140, emoji: 48, gif: 200 };

let realSize = false;
let shape = null; // size of the picture on show

function setUpChat(sticker, { width, height }) {
  const { items, extras } = lookOf(sticker);
  shape = { width, height };
  $('chat').hidden = !realSize;
  $('inline-line').hidden = goal().thing !== 'emoji';
  $('chat-line').textContent = extras.length ? 'Are we celebrating?' : items.length ? 'Going out tonight?' : 'How’s it going?';
  $('mini').dataset.size = CHAT_SIZE[options.target];
  for (const mini of minis) {
    const scale = mini.dataset.size / Math.max(width, height);
    const dense = Math.max(1, devicePixelRatio || 1);
    mini.style.width = `${width * scale}px`;
    mini.style.height = `${height * scale}px`;
    mini.width = Math.max(1, Math.round(width * scale * dense));
    mini.height = Math.max(1, Math.round(height * scale * dense));
  }
}

$('real-size').addEventListener('click', () => {
  realSize = !realSize;
  $('real-size').setAttribute('aria-pressed', realSize);
  if ($('preview').hidden) return;
  setUpChat(selected, shape);
  minis.forEach(mini => { if (mini.offsetParent) paintSmall(mini, $('preview')); });
});

// ---------- Playing moving stickers ----------

const player = {
  frames: [],
  ticks: 0,
  fps: 30,
  position: 0,
  paused: matchMedia('(prefers-reduced-motion: reduce)').matches,
  request: 0,
  start({ frames, fps }) {
    const { paused } = this;
    this.stop();
    this.paused = paused;
    this.frames = frames;
    this.fps = fps;
    this.ticks = frames.reduce((n, f) => n + f.hold, 0);
    this.position %= this.ticks;
    this.shown = null;
    this.draw();
    $('play').hidden = false;
    this.label();
    this.run();
  },
  stop() {
    cancelAnimationFrame(this.request);
    this.frames.forEach(f => f.bitmap.close());
    this.frames = [];
    $('play').hidden = true;
  },
  /** Freezes the picture for a moment. Whatever is shown next starts it again. */
  hold() { cancelAnimationFrame(this.request); },
  toggle() {
    this.paused = !this.paused;
    this.label();
    this.run();
  },
  label() { $('play').textContent = this.paused ? 'Play' : 'Pause'; },
  run() {
    cancelAnimationFrame(this.request);
    let before = null;
    const step = now => {
      if (this.paused || !this.frames.length) return;
      if (before !== null) this.position = (this.position + ((now - before) * this.fps) / 1000) % this.ticks;
      before = now;
      this.draw();
      this.request = requestAnimationFrame(step);
    };
    this.request = requestAnimationFrame(step);
  },
  draw() {
    let left = this.position;
    const frame = this.frames.find(f => (left -= f.hold) < 0) ?? this.frames[this.frames.length - 1];
    if (frame === this.shown) return;
    this.shown = frame;
    paint(frame.bitmap);
  },
};
$('play').addEventListener('click', () => player.toggle());

// ---------- Working on the preview: what a sticker wears, and parts that move by themselves ----------

const PAINTING = 0; // `editing` while someone is about to paint a new part
let editing = null; // id of the accessory, words or part that's being worked on
let view = null; // where things are on the picture on show
let nextItem = 1;
const live = makeLive($('live'), $('preview'));
live.rest(() => editing === PAINTING || !!stroke || (editing !== null && partOf(editing)?.how === '' && !hands.holding));

const nameOf = item => (item.kind === 'text' ? `“${item.text}”` : ITEMS[item.kind].name);
const itemOf = id => lookOf(selected).items.find(i => i.id === id);
const partOf = id => selected && lookOf(selected).parts.find(p => p.id === id);
const partName = part => `Part ${part.no}`;

function edit(id) {
  if (editing === id) return drawMoves();
  if (selected) {
    const look = lookOf(selected);
    look.parts = look.parts.filter(p => p.how || p.id === id); // nothing was picked for this one
  }
  editing = id;
  if (id === null) hands.frame(null);
  drawMoves();
  drawParts();
  render();
}

/** What the preview shows: a matrix from the artwork to the preview, and what's on it. */
function seen() {
  if (!view) return null;
  if (live.on) { const { scale, x, y, size } = live.puppet; return { at: [scale, 0, 0, scale, x, y], size, things: live.things() }; }
  const frame = player.frames.length ? player.shown : null;
  const [a, b, c, d, e, f] = frame?.at ?? view.at;
  const { x, y, w, h } = view.seat;
  const places = view.places[frame?.art ?? 0] ?? [];
  return {
    at: [a, b, c, d, a * x + c * y + e, b * x + d * y + f], size: { w, h },
    things: [...places.map(p => ({ ...p, x: p.x - x, y: p.y - y })), ...lookOf(selected).parts.map(part => partThing(part, puppetNow())).filter(Boolean)],
  };
}

let origin = null; // what's in hand, as it was when it was picked up

/** Changes an item or a part by what a hand did to it. Sizes are on the preview's scale. */
function change({ id, dx, dy, grow, turn, keys, at }) {
  const { scale, size: { w, h } } = live.puppet;
  const item = itemOf(id);
  if (item) {
    origin ??= { ...item, unit: live.puppet.items.find(i => i.id === id).places[0].unit };
    Object.assign(item, { dx: origin.dx + dx / scale / origin.unit, dy: origin.dy + dy / scale / origin.unit, scale: origin.scale * grow, turn: origin.turn + turn });
    return;
  }
  const part = partOf(id);
  const u = span(w, h) * scale;
  if (keys) {
    const { centre } = shapeNow(part) ?? { centre: { x: w / 2, y: h / 2 } };
    const [cx, cy] = [centre.x / span(w, h), centre.y / span(w, h)];
    part.strokes = part.strokes.map(({ r, points }) => ({ r: Math.min(0.4, Math.max(0.02, r * grow)), points: points.map((n, i) => (i % 2 ? cy + (n - cy) * grow + dy / u : cx + (n - cx) * grow + dx / u)) }));
    part.eye = part.how === 'blink' ? eyeOf(part) : null;
    return;
  }
  const { x, y } = live.puppet;
  origin ??= { trail: [] };
  const far = Math.hypot(dx, dy) / u;
  const give = far > 0.35 ? (0.35 + 0.2 * (1 - Math.exp((0.35 - far) / 0.2))) / far : 1; // it gets tougher the further it's pulled
  Object.assign(part, { grab: [(at[0] - x) / u, (at[1] - y) / u], dx: (dx / u) * give, dy: (dy / u) * give });
  origin.trail.push([part.dx, part.dy]);
}

const hands = makeHands({
  stage: $('stage'),
  canvas: $('preview'),
  layer: $('hands'),
  view: seen,
  solid: (x, y) => (live.on ? live.solid(x, y) : $('preview').getContext('2d').getImageData(Math.round(x), Math.round(y), 1, 1).data[3] > 200),
  eager: () => editing === PAINTING,
  soon: () => selected && piecesOf(selected).catch(() => {}),
  pick: edit,
  tap(point) {
    // While something is being worked on, a click beside it means it's done.
    if (!canMove() || (editing !== null && partOf(editing)?.how !== '')) return edit(null);
    painting.start(point);
    painting.end(false);
  },
  paint: { start: p => painting.start(p), move: p => painting.move(p), end: cancelled => painting.end(cancelled) },
  moving(by) {
    live.hold(by.id);
    change(by);
  },
  moved(by) {
    change(by);
    live.hold(null);
    const part = partOf(by.id);
    if (part && !by.keys) {
      // The way it was dragged is the way it goes.
      const { path, round, straight } = tidyPath(origin.trail);
      Object.assign(part, { path, round, how: !straight ? 'path' : part.how === 'spring' ? 'spring' : 'swing' });
      live.begin(part.id, PART_MOVES[part.how].seconds, round ? 0 : PART_MOVES[part.how].pulled); // carries on from where it was let go
    } else live.begin(by.id);
    origin = null;
    localChanged();
  },
  remove(id) {
    if (!partOf(id)) { takeOff(id); $('shelf').querySelector('button').focus(); return; }
    dropPart(id);
  },
});

function dropPart(id) {
  const look = lookOf(selected);
  look.parts = look.parts.filter(p => p.id !== id);
  if (editing === id) { editing = null; hands.frame(null); }
  localChanged();
  $('move-part').focus({ preventScroll: true });
}

// ---------- Painting a part ----------

let stroke = null; // { points, at, unit, part }: what's being painted right now, in points on the preview

const painting = {
  start(point) {
    if (!canMove()) return;
    const { at, size: { w, h } } = seen() ?? {};
    if (!at) return;
    if (player.frames.length) player.hold();
    // Before it has been dragged anywhere, more paint belongs to the same part.
    const part = editing && partOf(editing);
    stroke = { points: [point], at, size: { w, h }, part: part?.how === '' ? part : null };
    drawMarks();
  },
  move(point) {
    if (!stroke) return;
    const last = stroke.points.at(-1);
    if (Math.hypot(point[0] - last[0], point[1] - last[1]) > 2) stroke.points.push(point);
  },
  async end(cancelled) {
    if (!stroke) return;
    const { points, at: [a, b, c, d, e, f], size: { w, h }, part } = stroke;
    const u = span(w, h);
    const det = a * d - b * c;
    // Fewer points say just as much.
    const few = points.filter((p, i) => i === 0 || i === points.length - 1 || i % Math.ceil(points.length / 80) === 0);
    const painted = { r: brushSize(), points: few.flatMap(([x, y]) => [(d * (x - e) - c * (y - f)) / det / u, (a * (y - f) - b * (x - e)) / det / u]) };
    const sticker = selected;
    const ready = !cancelled && (await piecesOf(sticker).catch(() => null));
    stroke = null;
    if (!same(sticker, selected)) return;
    if (!ready || !shapeNow({ strokes: [painted] })) {
      if (!cancelled) help('Paint on the sticker itself.');
      if (editing === null) render();
      return;
    }
    if (part) { part.strokes = [...part.strokes, painted]; frameIt(); drawParts(); return; }
    const { parts } = lookOf(selected);
    const id = nextItem++;
    parts.push({ id, no: Math.max(0, ...parts.map(p => p.no)) + 1, strokes: [painted], dx: 0, dy: 0, how: '' });
    edit(id);
  },
};

const brushSize = () => +$('brush').value / 100;

/** The pieces of the sticker on show, once they're here. */
const puppetNow = () => (live.on ? live.puppet : stock.puppet && stock.look === piecesKey(selected, false) ? stock.puppet : null);
/** What was painted, as a shape. */
function shapeNow(part) {
  const puppet = puppetNow();
  const grid = puppet && gridFor(puppet, part);
  return grid && shapeOf(grid, part.strokes);
}

let pointed = null; // id of the part whose row someone points at
let marking = 0;
let pointer = null; // where the mouse is, to show the brush

/** Shows on the preview what's painted. Runs for as long as there's something to show. */
function drawMarks() {
  cancelAnimationFrame(marking);
  const canvas = $('marks');
  const part = editing && partOf(editing);
  if (!selected || $('preview').hidden || (!stroke && !part && editing !== PAINTING && !partOf(pointed))) { canvas.hidden = true; return; }
  marking = requestAnimationFrame(drawMarks);
  const { width, height } = $('preview');
  if (canvas.width !== width + PAD * 2 || canvas.height !== height + PAD * 2) { canvas.width = width + PAD * 2; canvas.height = height + PAD * 2; stretchOver(canvas, { width, height }); }
  canvas.hidden = false;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const at = stroke?.at ?? whereNow();
  const puppet = puppetNow();
  const { parts } = lookOf(selected);
  if (at && puppet) {
    const place = () => { ctx.setTransform(1, 0, 0, 1, PAD, PAD); ctx.transform(...at); };
    for (const one of parts) {
      const mine = one === part;
      const strong = one.id === pointed || (mine && !one.how);
      if (!strong && !mine && editing !== PAINTING) continue;
      const grid = gridFor(puppet, one);
      if (!grid) continue;
      place();
      const breath = 0.5 + 0.08 * Math.sin(performance.now() / 260);
      drawMark(ctx, grid, one, { fill: strong && !(mine && hands.holding) ? breath : 0, line: mine && hands.holding ? 0.35 : strong || mine ? 1 : 0.6 });
      const way = mine && hands.holding && origin ? null : (mine || strong) && !one.off && wayOf(grid, one);
      const size = 1 / Math.hypot(at[0], at[1]);
      if (way) drawWay(ctx, way.points, colourOf(one), { heads: way.heads, size });
      if (mine && origin?.trail) {
        const u = span(grid.w, grid.h);
        drawWay(ctx, [[0, 0], ...origin.trail].map(([x, y]) => [(one.grab[0] + x) * u, (one.grab[1] + y) * u]), colourOf(one), { heads: 1, size });
      }
    }
  }
  ctx.setTransform(1, 0, 0, 1, PAD, PAD);
  const next = colourOf(stroke?.part ?? (part && !part.how ? part : null) ?? { no: Math.max(0, ...parts.map(p => p.no)) + 1 });
  const thick = at && puppet ? brushSize() * span(puppet.size.w, puppet.size.h) * Math.hypot(at[0], at[1]) * 2 : 50;
  if (stroke) {
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.globalAlpha = 0.6;
    ctx.strokeStyle = next;
    ctx.lineWidth = thick;
    ctx.beginPath();
    stroke.points.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
    if (stroke.points.length === 1) ctx.lineTo(stroke.points[0][0] + 0.1, stroke.points[0][1]);
    ctx.stroke();
    ctx.globalAlpha = 1;
  } else if (pointer && editing === PAINTING) {
    ctx.beginPath();
    ctx.arc(...pointer, thick / 2, 0, Math.PI * 2);
    ctx.lineWidth = 5; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.lineWidth = 2.5; ctx.strokeStyle = next; ctx.stroke();
  }
}
$('stage').addEventListener('pointermove', e => {
  const r = $('preview').getBoundingClientRect();
  pointer = e.pointerType === 'mouse' && r.width ? [((e.clientX - r.left) * $('preview').width) / r.width, ((e.clientY - r.top) * $('preview').height) / r.height] : null;
});
$('stage').addEventListener('pointerleave', () => { pointer = null; });

/** A matrix from the artwork to the preview. */
function whereNow() {
  if (!live.on) return seen()?.at;
  const { scale, x, y } = live.puppet;
  return [scale, 0, 0, scale, x, y];
}

/** Everything that moves by itself, each with a small picture of where it is. */
function drawParts() {
  if (!selected) return;
  const { parts, items } = lookOf(selected);
  const rows = [
    ...parts.filter(p => p.how || p.id === editing).map(part => ({ thing: part, name: partName(part), how: part.how ? PART_MOVES[part.how].name : 'New', part })),
    ...items.filter(i => i.how).map(item => ({ thing: item, name: nameOf(item), how: ITEM_MOVES[item.how].name })),
  ];
  $('parts').hidden = !rows.length;
  $('parts-hint').hidden = !!rows.length;
  $('move-part').textContent = rows.some(r => r.part) ? 'Paint another part' : 'Paint a part to move';
  $('parts').replaceChildren(...rows.map(({ thing, name, how, part }) => {
    const box = el('input', { type: 'checkbox', checked: !thing.off, title: 'On or off', ariaLabel: `${name} moves` });
    box.addEventListener('change', () => { if (box.checked) delete thing.off; else thing.off = true; localChanged(); });
    const picture = el('canvas', { width: 104, height: 104 });
    const open = el('button', { type: 'button', className: 'part-open', title: 'Change it', onclick: () => edit(thing.id) }, picture, el('span', {}, el('strong', { textContent: name }), el('small', { textContent: how })));
    open.setAttribute('aria-pressed', thing.id === editing);
    const away = el('button', { type: 'button', className: 'part-away', textContent: '×', title: 'Delete', ariaLabel: `Delete the movement of ${name}`, onclick: () => { if (part) dropPart(thing.id); else { thing.how = ''; localChanged(); } } });
    const row = el('li', {}, box, open, away);
    if (part) {
      row.style.setProperty('--mark', colourOf(part));
      const point = on => () => { pointed = on ? part.id : pointed === part.id ? null : pointed; drawMarks(); };
      row.addEventListener('pointerenter', point(true));
      row.addEventListener('pointerleave', point(false));
      open.addEventListener('focus', () => { if (open.matches(':focus-visible')) point(true)(); });
      open.addEventListener('blur', point(false));
    }
    drawPicture(picture, thing, part);
    return row;
  }));
  if (!rows.some(r => r.thing.id === pointed)) pointed = null;
}

const pictures = new WeakMap(); // the latest picture of everything in the list
/** The sticker, pale, with one part of it standing out. */
async function drawPicture(canvas, thing, part) {
  const sticker = selected;
  const ctx = canvas.getContext('2d');
  const before = pictures.get(thing);
  if (before) ctx.drawImage(before, 0, 0); // until there's a new one
  pictures.set(thing, canvas);
  const puppet = live.on && same(working.sticker, sticker) ? live.puppet : await piecesOf(sticker).catch(() => null);
  if (!puppet || pictures.get(thing) !== canvas) return;
  ctx.clearRect(0, 0, 104, 104);
  ctx.imageSmoothingQuality = 'high';
  const { size: { w, h }, scale, zoom, margin } = puppet;
  if (!part) {
    const { image } = (puppet.all ?? puppet.items).find(i => i.id === thing.id)?.body ?? {};
    if (!image) return;
    const s = 96 / Math.max(image.width, image.height);
    ctx.drawImage(image, 52 - (image.width * s) / 2, 52 - (image.height * s) / 2, image.width * s, image.height * s);
    return;
  }
  const s = 96 / Math.max(w, h);
  ctx.setTransform(s, 0, 0, s, 52 - (w * s) / 2, 52 - (h * s) / 2);
  const { image } = puppet.bodies[0].body;
  ctx.globalAlpha = 0.45;
  ctx.drawImage(image, -margin / scale, -margin / scale, image.width / zoom / scale, image.height / zoom / scale);
  ctx.globalAlpha = 1;
  drawMark(ctx, gridFor(puppet, part) ?? puppetGrid(puppet), part, { fill: 0.95 });
}

/** After something got, changed or lost a movement of its own. */
function localChanged() {
  const look = lookOf(selected);
  if (isLocal(look)) { if (!motionOf(selected)) look.motion.kind = 'hold'; } else if (look.motion.kind === 'hold' && !look.extras.length) look.motion.kind = '';
  touch(selected);
  drawMotion();
  drawMoves();
  drawSteps();
  render();
}

/** The row of movements for whatever is being worked on. It takes the place of the buttons above the preview. */
function drawMoves() {
  const item = editing && itemOf(editing);
  const part = editing && partOf(editing);
  const thing = item || part;
  const brush = editing === PAINTING;
  $('moves').hidden = !thing && !brush;
  $('stage-bar').hidden = !!thing || brush;
  $('moves-list').hidden = !thing || !canMove();
  $('brush-row').hidden = !brush && part?.how !== '';
  if (part?.how === '') $('moves-list').hidden = false;
  $('moves-done').textContent = brush ? 'Cancel' : 'Done';
  $('stage').classList.toggle('painting', brush);
  if (thing) {
    const list = item ? { '': { name: 'Still' }, ...ITEM_MOVES } : PART_MOVES;
    const kind = item ? 'item' : part.path ? 'part with a path' : 'part';
    if ($('moves-list').dataset.kind !== kind) {
      $('moves-list').dataset.kind = kind;
      $('moves-list').replaceChildren(...Object.entries(list).filter(([how]) => how !== 'path' || part.path).map(([how, { name }]) => {
        const box = el('input', { type: 'radio', name: 'how', value: how });
        box.addEventListener('change', () => setMove(how));
        return el('label', {}, box, el('span', { textContent: name }));
      }));
    }
    document.querySelectorAll('input[name=how]').forEach(box => { box.checked = box.value === (thing.how ?? '') && (!part || !!part.how); });
    const chip = $('moves-list').querySelector('label:has(:checked)');
    if (chip) $('moves-list').scrollLeft = chip.offsetLeft - ($('moves-list').clientWidth - chip.offsetWidth) / 2; // on phones the row is longer than the screen
  }
  help(item ? 'Drag it anywhere.'
    : part ? (part.how ? 'Drag it again to draw another way.' : 'Now drag it the way it should go.')
      : brush ? 'Paint over a part, or draw a line round it.' : '');
  drawMarks();
}

/** A line of help on the preview itself, where people are looking. */
function help(text) {
  $('tip').textContent = text;
  $('tip').hidden = !text;
}

/** Where a blink closes: round the eye that was painted, or near enough. */
function eyeOf(part) {
  const shape = shapeNow(part);
  if (!shape) return null;
  const { w, h } = shape.size;
  const u = span(w, h);
  const spot = { x: shape.centre.x / w, y: shape.centre.y / h, r: (shape.radius * 1.5) / u };
  return centreOn(live.puppet ?? stock.puppet, spot) ?? spot;
}

function setMove(how) {
  const [item, part] = [itemOf(editing), partOf(editing)];
  if (item) item.how = how;
  if (part) {
    part.how = how;
    const shape = shapeNow(part);
    if (how === 'blink') part.eye = eyeOf(part);
    if (shape && !part.dx && !part.dy) {
      // Never dragged, so it goes sideways as seen from its joint, like an ear or a tail would.
      const u = span(shape.size.w, shape.size.h);
      const [ax, ay] = [shape.tip.x - shape.pivot.x, shape.tip.y - shape.pivot.y];
      const long = Math.hypot(ax, ay);
      Object.assign(part, long > shape.radius * 0.3 ? { dx: (-ay / u) * 0.4, dy: (ax / u) * 0.4 } : { dx: 0.06, dy: 0 });
    }
  }
  const { seconds, from = 0 } = (part ? PART_MOVES : ITEM_MOVES)[how] ?? { seconds: 1 };
  live.begin(editing, seconds, from);
  localChanged();
}

$('moves-done').addEventListener('click', () => edit(null));
$('move-part').addEventListener('click', e => {
  if (e.detail === 0) { // pressed with a key: there's no pointer to paint with, so start with a dab in the middle
    edit(null);
    const { size: { w, h } } = seen();
    const u = span(w, h);
    const { parts } = lookOf(selected);
    parts.push({ id: nextItem, no: Math.max(0, ...parts.map(p => p.no)) + 1, strokes: [{ r: 0.08, points: [w / 2 / u, h / 2 / u] }], dx: 0, dy: 0, how: '' });
    return edit(nextItem++);
  }
  edit(PAINTING);
});
$('stage').addEventListener('pointerdown', e => { if (editing === PAINTING) return; if (e.target === $('stage') || e.target.closest('#stage-bar, .chat, .placeholder')) edit(null); });
addEventListener('keydown', e => { if (e.key === 'Escape' && !hands.holding) edit(null); });

/** Where the artwork is on the page, or null while it's turned or stretched. */
function whereabouts() {
  const now = !$('preview').hidden && seen();
  if (!now) return null;
  const [a, b, , , x, y] = now.at;
  if (Math.abs(b) > 0.02 || a <= 0) return null;
  const canvas = $('preview');
  const s = canvas.clientWidth / canvas.width;
  return { x: canvas.offsetLeft + x * s, y: canvas.offsetTop + y * s, w: a * now.size.w * s };
}

/** A sticker is always as large as it can be, so its size changes when something sticks out further. It glides there. */
function glide(from) {
  const to = from && whereabouts();
  if (!to || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const s = from.w / to.w;
  if (Math.abs(s - 1) < 0.004 && Math.hypot(from.x - to.x, from.y - to.y) < 1) return;
  for (const node of [$('preview'), $('hands')]) {
    const [x, y] = [from.x - node.offsetLeft - (to.x - node.offsetLeft) * s, from.y - node.offsetTop - (to.y - node.offsetTop) * s];
    node.animate([{ transformOrigin: '0 0', transform: `translate(${x}px, ${y}px) scale(${s})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: 260, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1.1)' });
  }
}

// ---------- The sticker in pieces, for working on the preview ----------

/** What the pieces look like, and with `layout`, also where they were. How things move doesn't matter here. */
function piecesKey(sticker, layout) {
  const { options: { items, parts, ...rest }, ...other } = request(sticker);
  return JSON.stringify([other, rest, items.map(({ how, off, dx, dy, turn, ...item }) => (layout ? { ...item, dx, dy, turn } : item))]);
}

let stock = { key: null }; // the newest pieces, fetched before they're needed
let refit = false; // whether the sticker may change size on the preview, because something was added
let working = null; // { sticker, key } of the pieces on show

function piecesOf(sticker, keep = null) {
  const key = `${piecesKey(sticker, true)}${keep ? ' kept' : ''}`;
  if (stock.key === key) return stock.promise;
  const was = structuredClone(lookOf(sticker).items);
  const promise = call(sticker.doc.entry, 'pieces', { ...request(sticker), keep }).then(puppet => {
    puppet?.items.forEach(item => { item.was = was.find(i => i.id === item.id); });
    if (stock.key === key) stock.puppet = puppet;
    return puppet;
  });
  stock = { key, promise, look: piecesKey(sticker, false) };
  promise.catch(() => { if (stock.promise === promise) stock = { key: null }; });
  return promise;
}

/** Shows the sticker in pieces, with a frame round whatever is being worked on. */
async function workOn(sticker) {
  const key = piecesKey(sticker, false);
  const staying = live.on && same(working.sticker, sticker);
  if (!staying || working.key !== key || refit) {
    const { width, height, scale, x, y, of } = live.puppet ?? {};
    const puppet = await piecesOf(sticker, staying && !refit ? { width, height, scale, x, y, of } : null);
    if (!same(sticker, selected) || editing === null) return false;
    if (!puppet) { current = null; showPlaceholder('Nothing to show yet. Turn on a layer to make a sticker.'); return true; }
    if (piecesKey(sticker, false) !== key) return false;
    refit = false;
    const from = whereabouts();
    player.stop();
    $('preview').hidden = false;
    $('placeholder').textContent = '';
    live.show(puppet, lookOf(sticker), 2 ** (lookOf(sticker).motion.speed / 2));
    view ??= {};
    working = { sticker, key };
    hands.layout();
    if (!hands.pressing) glide(from);
  }
  current = { sticker, key: null, file: null };
  clearTimeout(encodeTimer);
  $('download').disabled = false;
  if (!hands.holding) frameIt();
  $('facts').textContent = editing === PAINTING ? '' : 'Press Done when you like it.';
  drawMarks();
  return true;
}

function frameIt() {
  if (!live.on) return;
  const { scale, x, y } = live.puppet;
  const place = editing && live.things().find(t => t.id === editing);
  const [item, part] = [itemOf(editing), partOf(editing)];
  if (!place) return hands.frame(null);
  const on = place.hit && ((px, py) => place.hit((px - x) / scale, (py - y) / scale));
  hands.frame({ ...place, on, pending: part?.how === '', least: item && 0.25 / item.scale, most: item && 4 / item.scale, x: place.x * scale + x, y: place.y * scale + y, w: place.w * scale, h: place.h * scale }, item ? nameOf(item) : `${partName(part)}${part.how ? `: ${PART_MOVES[part.how].name}` : ''}`);
}

const discard = result => { result?.bitmap?.close(); result?.frames?.forEach(f => f.bitmap.close()); };

// ---------- Rendering ----------
// Only the newest request matters. While one is running, later changes collapse into a single follow-up.

let rendering = false;
let stale = false;
let shownKey = null;
let encodeTimer;

async function render() {
  if (rendering) { stale = true; return; }
  rendering = true;
  do {
    stale = false;
    if (!selected) break;
    const sticker = selected;
    const key = fullSignature(sticker);
    const waitingNote = setTimeout(() => { $('facts').textContent = 'Drawing…'; }, 500);
    try {
      if (editing !== null) {
        if (!(await workOn(sticker))) stale = !!selected;
        clearTimeout(waitingNote);
        continue;
      }
      const result = await call(sticker.doc.entry, 'render', fullRequest(sticker));
      clearTimeout(waitingNote);
      if (!same(sticker, selected) || editing !== null) { discard(result); stale = !!selected; continue; }
      if (result) show(sticker, key, result);
      else { current = null; showPlaceholder('Nothing to show yet. Turn on a layer to make a sticker.'); }
    } catch (error) {
      clearTimeout(waitingNote);
      if (same(sticker, selected)) { current = null; showPlaceholder(`This sticker couldn’t be drawn. ${friendly(error)}`); }
    }
  } while (stale);
  rendering = false;
  refreshThumbs();
}

function show(sticker, key, result) {
  const canvas = $('preview');
  const { width, height } = result.bitmap ?? result.frames[0].bitmap;
  const from = live.on && same(working.sticker, sticker) ? whereabouts() : null;
  live.hide();
  view = { places: result.places, at: result.at, seat: result.seat };
  canvas.width = width;
  canvas.height = height;
  canvas.hidden = false;
  setUpChat(sticker, { width, height });
  if (result.frames) player.start(result);
  else {
    player.stop();
    paint(result.bitmap);
    paintThumb(sticker, signature(sticker), result.bitmap);
    result.bitmap.close();
  }
  $('placeholder').textContent = '';
  const identity = `${sticker.doc.id}:${sticker.root}`;
  if (shownKey !== identity) {
    shownKey = identity;
    canvas.classList.remove('slap');
    void canvas.offsetWidth; // restart the animation
    canvas.classList.add('slap');
  }
  current = { sticker, key, file: null };
  drawNotes(sticker, result);
  clearTimeout(encodeTimer);
  $('download').disabled = false;
  hands.frame(null);
  glide(from);
  drawMoves();
  piecesOf(sticker).catch(() => {}); // so that whatever is grabbed next follows at once
  $('facts').textContent = `${describe(result)}. ${result.frames ? 'Saving…' : ''}`;
  encodeTimer = setTimeout(() => prepare(current, result), result.frames ? 600 : 250);
}

const describe = ({ width, height, seconds }) => `${width} × ${height} px${seconds ? `, ${seconds.toFixed(1)} s` : ''}`;

const weight = bytes => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`);

/** Encode in the background once things settle, so the size is known and downloading is instant. */
async function prepare(item, result) {
  try {
    const file = await encode(item.sticker);
    if (current !== item) return;
    item.file = file;
    $('facts').textContent = `${describe(result)}, ${weight(file.size)}. ${result.frames ? goal().fits : goal().fitsStill ?? goal().fits}`;
  } catch (error) {
    if (current === item) $('facts').textContent = error.message;
  }
}

async function encode(sticker) {
  const result = await call(sticker.doc.entry, 'render', { ...fullRequest(sticker), encode: true });
  return result && new File([result.blob], fileName(sticker, result.ext), { type: result.blob.type });
}

function showPlaceholder(text) {
  player.stop();
  live.hide();
  view = null;
  hands.frame(null);
  help('');
  $('preview').hidden = true;
  $('chat').hidden = true;
  $('placeholder').textContent = text;
  $('facts').textContent = '';
  $('notes').replaceChildren();
  $('download').disabled = true;
  clearTimeout(encodeTimer);
  shownKey = null;
}

function drawNotes({ doc }, { opaque, notes, small, specks, backdrop }) {
  const out = [];
  if (doc.mode === 'whole' && doc.hiddenBackgrounds.length && !doc.noticed) {
    const names = doc.hiddenBackgrounds.map(n => `“${n}”`).join(' and ');
    const note = el('p', { className: 'note' }, `Peel hid ${names} so your sticker is see-through around the edges.`);
    note.append(el('button', { type: 'button', textContent: 'Got it', onclick: () => { doc.noticed = true; note.remove(); } }));
    out.push(note);
  }
  if (backdrop) {
    const note = el('p', { className: 'note' }, doc.cutout ? 'Removed the plain background.' : 'This has a plain background.');
    note.append(el('button', { type: 'button', textContent: doc.cutout ? 'Put back' : 'Remove it', onclick: () => { doc.cutout = !doc.cutout; render(); } }));
    out.push(note);
  }
  if (specks) {
    const count = specks === 1 ? '1 stray speck' : `${specks} stray specks`;
    const note = el('p', { className: 'note' }, options.clean ? `Removed ${count}.` : `Found ${count}, maybe from an accidental tap.`);
    note.append(el('button', { type: 'button', textContent: options.clean ? 'Put back' : 'Clean up', onclick: () => $('clean').click() }));
    out.push(note);
  }
  if (opaque && !backdrop) {
    out.push(el('p', { className: 'note' }, `This has no see-through areas, so the sticker will be a rectangle. ${doc.picture ? 'Pictures with a plain or see-through background get a cut-out shape.' : 'Hide the background layer, or erase it in Photoshop.'}`));
  }
  if (small) out.push(el('p', { className: 'note' }, 'This artwork is small and may look soft at sticker size.'));
  if (notes.length) out.push(el('p', { className: 'note' }, `Colours or effects may differ from Photoshop, because this artwork uses ${new Intl.ListFormat('en').format(notes)}. For an exact match, hide the background in Photoshop, save, and drop the file in again.`));
  $('notes').replaceChildren(...out);
}

// ---------- Tray ----------

let thumbs = [];
let thumbsRunning = false;

const sortable = makeSortable($('tray'), nodes => {
  order = nodes.map(node => keyOf(thumbs.find(t => t.node === node).sticker));
  touch('order');
  drawTray();
});

/** Shift with an arrow key does what dragging does. */
function moveByKey(e, sticker) {
  const step = e.shiftKey && { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!step) return;
  e.preventDefault();
  const keys = allStickers().map(keyOf);
  const from = keys.indexOf(keyOf(sticker));
  const to = from + step;
  if (to < 0 || to >= keys.length) return;
  [keys[from], keys[to]] = [keys[to], keys[from]];
  order = keys;
  touch('order');
  drawTray();
  thumbs[to].node.firstElementChild.focus();
  $('moved').textContent = `${fileName(sticker, '').slice(0, -1)} is now ${to + 1} of ${keys.length}`;
}

function drawTray() {
  sortable.cancel();
  const old = new Map(thumbs.map(t => [keyOf(t.sticker), t]));
  thumbs = allStickers().map(sticker => {
    const kept = old.get(keyOf(sticker));
    const canvas = kept?.canvas ?? el('canvas', { width: 1, height: 1 });
    const label = fileName(sticker, '').slice(0, -1);
    const pick = el('button', { type: 'button', title: `${label}. Drag to change the order.`, ariaLabel: label, onclick: () => select(sticker), onkeydown: e => moveByKey(e, sticker) }, canvas);
    pick.setAttribute('aria-keyshortcuts', 'Shift+ArrowLeft Shift+ArrowRight');
    if (same(sticker, selected)) pick.setAttribute('aria-current', 'true');
    const remove = el('button', { type: 'button', className: 'remove', textContent: '×', ariaLabel: `Remove ${label}`, onclick: () => removeSticker(sticker) });
    return { sticker, canvas, key: kept?.key, node: el('div', { className: 'thumb' }, pick, remove) };
  });
  const scroll = $('tray').scrollLeft;
  $('tray').replaceChildren(...thumbs.map(t => t.node));
  $('tray').scrollLeft = scroll;
  $('download-all').hidden = thumbs.length < 2;
  $('download-all').textContent = `Download all ${thumbs.length} as a ZIP`;
  drawSteps();
  refreshThumbs();
}

/** How to add the sticker, which depends on the app and on whether it moves. */
function drawSteps() {
  const { target } = options;
  const moving = allStickers().map(s => !!motionOf(s));
  const allMove = moving.length > 0 && moving.every(Boolean);
  const someMove = moving.includes(true);
  document.querySelectorAll('#how [data-for]').forEach(part => { part.hidden = part.dataset.for !== target; });
  if (target === 'whatsapp') {
    $('whatsapp-still').hidden = allMove;
    $('whatsapp-moving').hidden = !someMove;
  }
  $('how-title').textContent = { telegram: 'Add it to Telegram', 'telegram-emoji': 'Add it to Telegram', whatsapp: 'Add it to WhatsApp', emoji: 'Add it to Discord or Slack', gif: 'Use your GIF' }[target];
  $('command').textContent = allMove ? '/newvideo' : '/newpack';
  $('emoji-kind').textContent = allMove ? 'video' : 'static';
  document.querySelectorAll('.mixed').forEach(part => { part.hidden = !someMove || allMove; });
  $('download').textContent = `Download ${goal().thing}`;
}

function removeSticker({ doc, root }) {
  if (root === null || stickersOf(doc).length === 1) return closeDoc(doc);
  doc.visible.split.delete(root);
  settled();
  if (same(selected, { doc, root })) select(stickersOf(doc)[0]);
  else { drawTray(); drawLayers(); drawScope(); }
}

function paintThumb(sticker, key, bitmap) {
  const thumb = thumbs.find(t => same(t.sticker, sticker));
  if (!thumb) return;
  const scale = 160 / Math.max(bitmap.width, bitmap.height);
  thumb.canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  thumb.canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = thumb.canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, thumb.canvas.width, thumb.canvas.height);
  thumb.key = key;
}

/** Bring thumbnails up to date one at a time, always giving way to the main preview. */
async function refreshThumbs() {
  if (thumbsRunning) return;
  thumbsRunning = true;
  for (;;) {
    if (rendering) break; // render() calls back here when it finishes
    const next = thumbs.find(t => t.key !== signature(t.sticker));
    if (!next) break;
    const key = signature(next.sticker);
    next.key = key;
    try {
      const result = await call(next.sticker.doc.entry, 'render', request(next.sticker));
      if (result) { paintThumb(next.sticker, key, result.bitmap); result.bitmap.close(); }
    } catch { /* the main preview reports problems when this sticker is opened */ }
  }
  thumbsRunning = false;
}

// ---------- Controls ----------

function select(sticker) {
  const changedDoc = selected?.doc !== sticker.doc;
  if (!same(selected, sticker)) { editing = null; stroke = null; hands.frame(null); }
  selected = sticker;
  $('controls').inert = false;
  drawTray();
  drawLayers(changedDoc);
  drawLook();
  render();
}

/** The controls that belong to the selected sticker alone. */
function drawLook() {
  drawMotion();
  drawDress();
  drawParty();
}

function drawMotion() {
  const { motion: { speed }, extras, parts, items } = lookOf(selected);
  const own = ['timeline', 'flipbook'];
  for (const o of $('motion').options) if (own.includes(o.value)) o.hidden = o.disabled = !canPlay(selected, o.value);
  $('own-frames').hidden = !own.some(kind => canPlay(selected, kind));
  $('hold').hidden = $('hold').disabled = !extras.length && !isLocal({ parts, items });
  const motion = motionOf(selected);
  $('motion').value = motion?.kind ?? '';
  $('motion').disabled = !canMove();
  $('no-motion').hidden = canMove();
  $('speed-row').hidden = !motion;
  $('part-field').hidden = !canMove();
  drawParts();
  $('speed').value = speed;
  const factor = 2 ** (speed / 2);
  $('speed-value').textContent = `${factor.toFixed(factor < 1 ? 2 : 1).replace(/\.?0+$/, '')}×`;
  // GIFs have no half see-through pixels, so there's nothing to make a soft shadow from.
  const hard = (motion ? goal().moving : goal().still).as === 'gif';
  $('shadow').disabled = hard;
  $('shadow').checked = options.shadow && !hard;
  drawScope();
}

/** Says whose movement and party these are, and offers to share them once they differ. */
function drawScope() {
  const all = allStickers();
  $('scope').hidden = all.length < 2;
  if (all.length < 2) return;
  const { doc, root } = selected;
  $('scope-name').textContent = root === null ? baseName(doc) : doc.names.get(root);
  $('use-for-all').textContent = `Use for all ${all.length}`;
  $('use-for-all').hidden = all.every(s => sameLook(s, selected));
}

/** Everything worn except words, which belong to one sticker. */
const clothes = look => look.items.filter(i => i.kind !== 'text');
const outfit = look => JSON.stringify([...clothes(look), ...look.parts.filter(p => p.how)].map(({ id, ...rest }) => rest));

function sameLook(sticker, model) {
  const [a, b] = [lookOf(sticker), lookOf(model)];
  const { kind, speed } = b.motion;
  const moves = !canPlay(sticker, kind) || (a.motion.kind === kind && (!kind || a.motion.speed === speed));
  return moves && a.tint === b.tint && a.extras.join() === b.extras.join() && outfit(a) === outfit(b);
}

$('use-for-all').addEventListener('click', () => {
  const from = structuredClone(lookOf(selected));
  const all = allStickers();
  for (const sticker of all) {
    if (same(sticker, selected)) continue;
    const look = lookOf(sticker);
    const { motion, items, extras, tint, beforeParty } = look;
    look.beforeParty = from.beforeParty && (beforeParty ?? structuredClone({ motion, items, extras, tint }));
    if (canPlay(sticker, from.motion.kind)) look.motion = { ...from.motion };
    look.items = [...clothes(from).map(item => ({ ...item, id: nextItem++ })), ...items.filter(i => i.kind === 'text')];
    look.parts = from.parts.filter(p => p.how).map(part => ({ ...part, id: nextItem++ }));
    look.extras = [...from.extras];
    look.tint = from.tint;
    touch(sticker);
  }
  $('moved').textContent = `All ${all.length} now match ${$('scope-name').textContent}`;
  $('motion').focus(); // the button is about to go
  drawTray();
  drawScope();
});

// ---------- Dressing up ----------

const newItem = kind => ({ id: nextItem++, kind, dx: 0, dy: 0, scale: 1, turn: 0, how: '' });
let wordsColor = '#ff3d6e';

$('themes').append(...Object.entries(THEMES).map(([id, { name }]) => {
  const box = el('input', { type: 'radio', name: 'theme', value: id, checked: id === options.theme });
  box.addEventListener('change', () => { options.theme = id; remember(); drawShelf(); if (selected) drawParty(); });
  return el('label', {}, box, el('span', { textContent: name }));
}));

const tiles = new Map(); // finished drawings for the shelf
function drawShelf() {
  $('shelf').replaceChildren(...THEMES[options.theme].items.map(kind => {
    const key = `${options.style} ${kind}`;
    if (!tiles.has(key)) {
      const { canvas } = craft(ITEMS[kind].parts, options.style, 120);
      const tile = el('canvas', { width: 96, height: 96 });
      const scale = 90 / Math.max(canvas.width, canvas.height);
      const [w, h] = [canvas.width * scale, canvas.height * scale];
      const ctx = tile.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(canvas, 48 - w / 2, 48 - h / 2, w, h);
      tiles.set(key, tile);
    }
    const { name } = ITEMS[kind];
    const button = el('button', { type: 'button', title: name, ariaLabel: name, onclick: () => wearOrNot(kind) }, tiles.get(key));
    button.dataset.kind = kind;
    return button;
  }));
  if (selected) drawDress();
}

function drawDress() {
  const { items } = lookOf(selected);
  for (const button of $('shelf').children) button.setAttribute('aria-pressed', items.some(i => i.kind === button.dataset.kind));
  const words = items.find(i => i.kind === 'text');
  if (document.activeElement !== $('words')) $('words').value = words?.text ?? '';
  $('words-color').value = words?.colour ?? wordsColor;
}

function dressChanged() {
  drawDress();
  localChanged();
}

function wearOrNot(kind) {
  const { items } = lookOf(selected);
  const worn = items.find(i => i.kind === kind);
  if (worn) return takeOff(worn.id);
  const item = newItem(kind);
  // Words stay on top, or a scarf could cover them.
  const at = items.findIndex(i => i.kind === 'text');
  items.splice(at < 0 ? items.length : at, 0, item);
  editing = item.id;
  refit = true;
  dressChanged();
}

function takeOff(id) {
  const look = lookOf(selected);
  look.items = look.items.filter(i => i.id !== id);
  if (editing === id) editing = null;
  dressChanged();
}

$('words').addEventListener('input', e => {
  const { items } = lookOf(selected);
  const words = items.find(i => i.kind === 'text');
  const text = e.target.value;
  if (!text.trim()) return words && takeOff(words.id);
  if (words) words.text = text;
  else { items.push({ ...newItem('text'), text, colour: wordsColor }); refit = true; }
  editing = items.at(-1).id;
  dressChanged();
});
$('words').addEventListener('keydown', e => { if (e.key === 'Enter') { e.target.blur(); edit(null); } });
$('words-color').addEventListener('input', e => {
  wordsColor = e.target.value;
  const words = lookOf(selected).items.find(i => i.kind === 'text');
  if (!words) return;
  words.colour = wordsColor;
  dressChanged();
});
document.querySelectorAll('input[name=style]').forEach(box => {
  box.checked = box.value === options.style;
  box.addEventListener('change', () => { options.style = box.value; drawShelf(); optionsChanged(); });
});

// ---------- Party ----------

const extras = [...document.querySelectorAll('input[name=extra]')];

function drawParty() {
  const look = lookOf(selected);
  extras.forEach(box => { box.checked = look.extras.includes(box.value); });
  $('party').textContent = look.beforeParty ? 'Different party' : options.theme === 'party' ? 'Party mode' : `${THEMES[options.theme].name} party`;
  $('outline-color').value = look.tint ?? options.outlineColor;
  $('party-over').hidden = !look.beforeParty;
}

function partyChanged() {
  touch(selected);
  editing = null;
  hands.frame(null);
  drawMoves();
  drawLook();
  drawSteps();
  render();
}

const PARTY_MOVES = ['wiggle', 'bounce', 'dance', 'jelly', 'peekaboo', 'spin', 'backflip', 'coin', 'zoomies', 'heartbeat', 'float'];
/** A random pick that's different from last time. */
const another = (list, last) => { const rest = list.filter(x => String(x) !== String(last)); return rest[Math.floor(Math.random() * rest.length)]; };

/** Two or three things from the theme that don't sit in the same place, and not the same ones as last time. */
function partyOutfit({ items }, before) {
  const last = before.map(i => i.kind).sort().join();
  for (;;) {
    const mixed = [...items].sort(() => Math.random() - 0.5);
    const picks = mixed.filter((kind, i) => mixed.findIndex(k => ITEMS[k].at === ITEMS[kind].at) === i).slice(0, 2 + Math.round(Math.random()));
    // One of them gets a movement of its own.
    if (picks.sort().join() !== last) return picks.map((kind, i) => ({ ...newItem(kind), how: i === 0 && canMove() ? another(['swing', 'bounce', 'grow'], '') : '' }));
  }
}

$('party').addEventListener('click', () => {
  const look = lookOf(selected);
  look.beforeParty ??= structuredClone({ motion: look.motion, items: look.items, extras: look.extras, tint: look.tint });
  const keepsOwnFrames = selected.doc.frames > 1 && look.beforeParty.motion.kind === 'timeline';
  if (canMove() && !keepsOwnFrames) look.motion.kind = another(PARTY_MOVES, look.motion.kind);
  const theme = THEMES[options.theme];
  look.items = [...partyOutfit(theme, clothes(look)), ...look.items.filter(i => i.kind === 'text')];
  look.extras = [...another(theme.extras, look.extras)];
  look.tint = theme.tint ?? null;
  $('party').classList.remove('go');
  void $('party').offsetWidth; // restart the animation
  $('party').classList.add('go');
  partyChanged();
});
$('party-over').addEventListener('click', () => {
  const look = lookOf(selected);
  Object.assign(look, look.beforeParty, { beforeParty: null });
  partyChanged();
  $('party').focus();
});
extras.forEach(box => box.addEventListener('change', () => {
  const look = lookOf(selected);
  look.extras = extras.filter(b => b.checked).map(b => b.value);
  // Confetti should fall, so extras on a still sticker set it moving. Choosing "None" afterwards freezes them.
  if (box.checked && !motionOf(selected)) look.motion.kind = 'hold';
  if (!look.extras.length && look.motion.kind === 'hold' && !isLocal(look)) look.motion.kind = '';
  partyChanged();
}));

function drawLayers() {
  const { doc } = selected;
  const split = doc.mode === 'split';
  $('mode-field').hidden = doc.roots.length < 2;
  document.querySelector(`input[name=mode][value=${doc.mode}]`).checked = true;
  $('layers-title').textContent = split ? 'Stickers in this file' : 'Layers';
  const visible = doc.visible[doc.mode];
  const row = node => {
    const box = el('input', { type: 'checkbox', checked: visible.has(node.id) });
    box.addEventListener('change', () => toggle(doc, node.id, box.checked));
    const item = el('li', {}, el('label', { className: node.group ? 'layer group' : 'layer', title: node.name }, box, el('span', { textContent: node.name })));
    if (node.children?.length) item.append(el('ul', {}, ...node.children.map(row)));
    return item;
  };
  const find = nodes => nodes.flatMap(n => (doc.roots.includes(n.id) ? [n] : n.children ? find(n.children) : []));
  const nodes = split ? find(doc.tree) : doc.tree;
  const scroll = $('layers').scrollTop;
  $('layers').replaceChildren(...nodes.map(row));
  $('layers').scrollTop = scroll;
  document.querySelector('.layers-field').hidden = !nodes.length;
}

function toggle(doc, id, on) {
  const visible = doc.visible[doc.mode];
  on ? visible.add(id) : visible.delete(id);
  edit(null);
  if (doc.mode === 'split' && doc.roots.includes(id)) {
    if (on) selected = { doc, root: id };
    else if (selected.root === id) selected = stickersOf(doc)[0] ?? selected;
    drawTray();
    drawLook();
    if (!stickersOf(doc).length) { current = null; showPlaceholder('No stickers turned on. Tick one in the list.'); return; }
  }
  render();
}

const remember = () => { try { localStorage.setItem('peel', JSON.stringify(options)); } catch { /* not essential */ } };

function optionsChanged() {
  $('outline-value').textContent = options.outline ? `${options.outline} px` : 'Off';
  remember();
  if (selected) render();
}

$('outline').value = options.outline;
$('outline-color').value = options.outlineColor;
$('shadow').checked = options.shadow;
$('outline').addEventListener('input', e => { options.outline = +e.target.value; optionsChanged(); });
$('outline-color').addEventListener('input', e => {
  options.outlineColor = e.target.value;
  if (selected) lookOf(selected).tint = null; // a party's own colour gives way
  optionsChanged();
});
$('shadow').addEventListener('change', e => { options.shadow = e.target.checked; optionsChanged(); });
$('target').value = options.target;
$('target').addEventListener('change', e => {
  options.target = e.target.value;
  edit(null);
  if (selected) { drawMotion(); drawSteps(); }
  optionsChanged();
});
$('clean').checked = options.clean;
$('clean').addEventListener('change', e => { options.clean = e.target.checked; optionsChanged(); });
optionsChanged();
drawShelf();

/** Keeps the movement for the next file and the next visit. Ones that need the file's own frames or party extras don't carry over. */
function rememberMotion() {
  const { kind, speed } = lookOf(selected).motion;
  if (['timeline', 'flipbook', 'hold'].includes(kind)) return;
  Object.assign(options, { movement: kind, speed });
  remember();
}
if (![...$('motion').options].some(o => o.value === options.movement)) options.movement = '';

$('motion').addEventListener('change', e => { lookOf(selected).motion.kind = e.target.value; edit(null); touch(selected); rememberMotion(); drawMotion(); drawSteps(); render(); });
$('speed').addEventListener('input', e => { lookOf(selected).motion.speed = +e.target.value; edit(null); touch(selected); rememberMotion(); drawMotion(); render(); });

document.querySelectorAll('input[name=mode]').forEach(input => input.addEventListener('change', () => {
  const { doc } = selected;
  doc.look = structuredClone(lookOf(selected)); // stickers not seen before start like this one
  doc.mode = input.value;
  select(stickersOf(doc)[0] ?? { doc, root: doc.roots[0] });
}));
document.querySelectorAll('input[name=chat]').forEach(input => input.addEventListener('change', () => { $('stage').dataset.chat = input.value; }));

const PAPERS = ['blue', 'pink', 'mint', 'night'];
function usePaper(paper) {
  options.paper = PAPERS.includes(paper) ? paper : 'blue';
  document.documentElement.dataset.paper = options.paper;
  document.querySelector('meta[name=theme-color]').content = getComputedStyle(document.documentElement).getPropertyValue('--liner').trim();
}
document.querySelectorAll('input[name=paper]').forEach(box => {
  box.checked = box.value === options.paper;
  box.addEventListener('change', () => { usePaper(box.value); remember(); });
});
usePaper(options.paper);

// ---------- Unsaved work ----------
// Outline and target are remembered anyway. What would be lost is anything done to a sticker that hasn't been downloaded since.

const unsaved = new Set(); // sticker keys, and 'order'
const askFirst = e => { e.preventDefault(); e.returnValue = true; };
const watch = () => (unsaved.size ? addEventListener : removeEventListener)('beforeunload', askFirst);
function touch(what) { unsaved.add(typeof what === 'string' ? what : keyOf(what)); watch(); }
function settled(...keys) {
  keys.forEach(key => unsaved.delete(key));
  const here = new Set(allStickers().map(keyOf));
  for (const key of unsaved) if (!here.has(key) && !(key === 'order' && here.size > 1)) unsaved.delete(key);
  watch();
}

// ---------- Saving ----------

function save(blob, name) {
  const link = el('a', { href: URL.createObjectURL(blob), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  $('how').open = true;
}

const currentFile = async () => (current?.file && current.key === fullSignature(selected) ? current.file : encode(selected));

async function busy(button, work) {
  button.disabled = true;
  try { await work(); } catch (error) { say(`The download didn’t finish. ${error.message}`); } finally { button.disabled = false; }
}

$('download').addEventListener('click', () => busy($('download'), async () => {
  const file = await currentFile();
  if (file) { settled(keyOf(selected)); save(file, file.name); }
}));

$('download-all').addEventListener('click', () => busy($('download-all'), async () => {
  const list = allStickers();
  const label = $('download-all').textContent;
  let done = 0;
  const work = async sticker => {
    const file = await encode(sticker);
    $('download-all').textContent = `Preparing ${++done} of ${list.length}…`;
    return file;
  };
  let made = [];
  try {
    // Moving stickers take a lot of memory each, so those are made one after another.
    if (list.some(motionOf)) for (const sticker of list) made.push(await work(sticker));
    else made = await Promise.all(list.map(work));
  } finally { $('download-all').textContent = label; }
  made = made.filter(Boolean);
  const names = numbered(made.map(file => file.name));
  const files = await Promise.all(made.map(async (file, i) => ({ name: names[i], bytes: new Uint8Array(await file.arrayBuffer()) })));
  settled(...unsaved);
  save(zip(files), docs.length === 1 ? fileName({ doc: docs[0], root: null }, 'zip') : 'stickers.zip');
}));

const canShare = (() => { try { return navigator.canShare?.({ files: [new File([''], 'a.png', { type: 'image/png' })] }) ?? false; } catch { return false; } })();
$('share').hidden = !canShare;
$('share').addEventListener('click', async () => {
  const file = await currentFile();
  const key = keyOf(selected);
  if (file) navigator.share({ files: [file] }).then(() => settled(key)).catch(() => {}); // closing the share sheet isn't an error
});

// ---------- Getting files in ----------

const pick = () => $('file').click();
$('choose').addEventListener('click', pick);
$('add').addEventListener('click', pick);
$('file').addEventListener('change', e => { openFiles(e.target.files); e.target.value = ''; });
$('sample').addEventListener('click', () => busy($('sample'), async () => {
  const buffer = await call(leastBusy(), 'sample');
  await openFiles([new File([buffer], 'Tangerine.psd')]);
}));

const hasFiles = e => e.dataTransfer?.types.includes('Files');
let depth = 0;
addEventListener('dragenter', e => { if (hasFiles(e)) { depth++; document.body.classList.add('dragging'); } });
addEventListener('dragleave', e => { if (hasFiles(e) && --depth <= 0) { depth = 0; document.body.classList.remove('dragging'); } });
addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  depth = 0;
  document.body.classList.remove('dragging');
  openFiles(e.dataTransfer.files);
});

addEventListener('paste', e => {
  const files = [...(e.clipboardData?.files ?? [])];
  if (!files.length) return;
  e.preventDefault();
  // Copied pictures all arrive with the same made-up name.
  openFiles(files.map(f => (/^image\.\w+$/.test(f.name) ? new File([f], f.name.replace('image', 'Pasted picture'), { type: f.type }) : f)));
});

// ---------- Working offline ----------

navigator.serviceWorker?.register('sw.js').then(async () => {
  const { active } = await navigator.serviceWorker.ready;
  active.postMessage('refresh');
}).catch(() => {}); // private windows may not allow it, and everything else still works
