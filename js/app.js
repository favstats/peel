import { zip } from './zip.js';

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

const DEFAULTS = { outline: 8, outlineColor: '#ffffff', shadow: true, clean: false };
const options = { ...DEFAULTS };
try { Object.assign(options, JSON.parse(localStorage.getItem('peel') || '{}')); } catch { /* storage is blocked or damaged */ }

const docs = [];
let nextDoc = 1;
let selected = null; // { doc, root }
let canMove = true; // whether this browser can encode video
let current = null; // latest finished render of the selected sticker

const stickersOf = doc => (doc.mode === 'whole' ? [{ doc, root: null }] : doc.roots.filter(id => doc.visible.split.has(id)).map(root => ({ doc, root })));
const allStickers = () => docs.flatMap(stickersOf);
const same = (a, b) => !!a && !!b && a.doc === b.doc && a.root === b.root;
const request = ({ doc, root }) => ({ doc: doc.id, root, visible: [...doc.visible[doc.mode]], options: { ...options } });
const signature = s => JSON.stringify(request(s));

/** How a sticker moves, or null. "From your file" choices only count where the file has frames for them. */
function motionOf({ doc, root }) {
  const { kind, speed } = doc.motion;
  if (!kind || (kind === 'timeline' && doc.frames < 2) || (kind === 'flipbook' && !(doc.flipbooks[root] > 1))) return null;
  return { kind, speed };
}
const fullRequest = s => ({ ...request(s), motion: motionOf(s) });
const fullSignature = s => JSON.stringify(fullRequest(s));

function fileName({ doc, root }, ext) {
  const base = doc.name.replace(/\.ps[db]$/i, '');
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
  if (!selected) showPlaceholder(list.length > 1 ? `Opening ${list.length} files…` : `Opening ${list[0].name}…`);
  // Show the first new file that's ready, unless the person has already picked something else.
  const before = selected;
  let shown = false;
  await Promise.all(list.map(file => openFile(file, doc => {
    if (shown || selected !== before) return drawTray();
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
    canMove = info.canMove;
    doc.motion = { kind: canMove && info.frames > 1 ? 'timeline' : '', speed: 0 };
    doc.names = new Map();
    const collect = nodes => nodes.forEach(n => { doc.names.set(n.id, n.name); n.children && collect(n.children); });
    collect(doc.tree);
    docs.push(doc);
    docs.sort((a, b) => a.id - b.id);
    ready(doc);
  } catch (error) {
    entry.load -= file.size;
    say(`${file.name} didn’t open. ${friendly(error)}`);
  }
}

function friendly({ message }) {
  if (/Color mode not supported/i.test(message)) return 'Its colour mode isn’t supported. In Photoshop choose Image > Mode > RGB Color, save, and try again.';
  if (/memory|allocation|too large/i.test(message)) return 'It’s too large for this browser. Shrink the image in Photoshop and try again.';
  if (/^(This|Your|Its) /.test(message)) return message;
  return 'The file may be damaged. Open it in Photoshop, save a copy, and try that.';
}

function closeDoc(doc) {
  docs.splice(docs.indexOf(doc), 1);
  doc.entry.load -= doc.size;
  call(doc.entry, 'close', { doc: doc.id });
  if (!docs.length) return reset();
  if (selected?.doc === doc) select(allStickers()[0] ?? { doc: docs[0], root: null });
  else drawTray();
}

function reset() {
  selected = current = null;
  player.stop();
  $('start').hidden = false;
  $('work').hidden = true;
  $('add').hidden = true;
}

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
    const canvas = $('preview');
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(frame.bitmap, 0, 0);
  },
};
$('play').addEventListener('click', () => player.toggle());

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
      const result = await call(sticker.doc.entry, 'render', fullRequest(sticker));
      clearTimeout(waitingNote);
      if (!same(sticker, selected)) { discard(result); stale = !!selected; continue; }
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
  canvas.width = result.width;
  canvas.height = result.height;
  if (result.frames) player.start(result);
  else {
    player.stop();
    canvas.getContext('2d').drawImage(result.bitmap, 0, 0);
    paintThumb(sticker, signature(sticker), result.bitmap);
    result.bitmap.close();
  }
  canvas.hidden = false;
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
  $('facts').textContent = `${describe(result)}. ${result.frames ? 'Making the video…' : ''}`;
  $('download').disabled = false;
  clearTimeout(encodeTimer);
  encodeTimer = setTimeout(() => prepare(current, result), result.frames ? 600 : 250);
}

const describe = ({ width, height, seconds }) => `${width} × ${height} px${seconds ? `, ${seconds.toFixed(1)} s` : ''}`;

/** Encode in the background once things settle, so the size is known and downloading is instant. */
async function prepare(item, result) {
  try {
    const file = await encode(item.sticker);
    if (current !== item) return;
    item.file = file;
    $('facts').textContent = `${describe(result)}, ${Math.max(1, Math.round(file.size / 1024))} KB. Fits Telegram’s rules.`;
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
  $('preview').hidden = true;
  $('placeholder').textContent = text;
  $('facts').textContent = '';
  $('notes').replaceChildren();
  $('download').disabled = true;
  clearTimeout(encodeTimer);
  shownKey = null;
}

function drawNotes({ doc }, { opaque, notes, small, specks }) {
  const out = [];
  if (doc.mode === 'whole' && doc.hiddenBackgrounds.length && !doc.noticed) {
    const names = doc.hiddenBackgrounds.map(n => `“${n}”`).join(' and ');
    const note = el('p', { className: 'note' }, `Peel hid ${names} so your sticker is see-through around the edges.`);
    note.append(el('button', { type: 'button', textContent: 'Got it', onclick: () => { doc.noticed = true; note.remove(); } }));
    out.push(note);
  }
  if (specks) {
    const count = specks === 1 ? '1 stray speck' : `${specks} stray specks`;
    const note = el('p', { className: 'note' }, options.clean ? `Removed ${count}.` : `Found ${count}, maybe from an accidental tap.`);
    note.append(el('button', { type: 'button', textContent: options.clean ? 'Put back' : 'Clean up', onclick: () => $('clean').click() }));
    out.push(note);
  }
  if (opaque) out.push(el('p', { className: 'note' }, 'This artwork has no see-through areas, so the sticker will be a rectangle. Hide the background layer, or erase it in Photoshop.'));
  if (small) out.push(el('p', { className: 'note' }, 'This artwork is small and may look soft at sticker size.'));
  if (notes.length) out.push(el('p', { className: 'note' }, `Colours or effects may differ from Photoshop, because this artwork uses ${new Intl.ListFormat('en').format(notes)}. For an exact match, hide the background in Photoshop, save, and drop the file in again.`));
  $('notes').replaceChildren(...out);
}

// ---------- Tray ----------

let thumbs = [];
let thumbsRunning = false;

function drawTray() {
  const old = new Map(thumbs.map(t => [`${t.sticker.doc.id}:${t.sticker.root}`, t]));
  thumbs = allStickers().map(sticker => {
    const kept = old.get(`${sticker.doc.id}:${sticker.root}`);
    const canvas = kept?.canvas ?? el('canvas', { width: 1, height: 1 });
    const label = fileName(sticker, '').slice(0, -1);
    const pick = el('button', { type: 'button', title: label, ariaLabel: label, onclick: () => select(sticker) }, canvas);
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

/** Telegram starts still and moving packs with different commands. */
function drawSteps() {
  const moving = allStickers().map(s => !!motionOf(s));
  $('command').textContent = moving.length && moving.every(Boolean) ? '/newvideo' : '/newpack';
  $('mixed').hidden = !(moving.includes(true) && moving.includes(false));
}

function removeSticker({ doc, root }) {
  if (root === null || stickersOf(doc).length === 1) return closeDoc(doc);
  doc.visible.split.delete(root);
  if (same(selected, { doc, root })) select(stickersOf(doc)[0]);
  else { drawTray(); drawLayers(); }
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
  selected = sticker;
  drawTray();
  drawLayers(changedDoc);
  drawMotion();
  render();
}

function drawMotion() {
  const { doc, root } = selected;
  const choices = $('motion').options;
  const has = { timeline: doc.frames > 1, flipbook: doc.flipbooks[root] > 1 };
  for (const o of choices) if (o.value in has) o.hidden = o.disabled = !has[o.value];
  $('own-frames').hidden = !has.timeline && !has.flipbook;
  const motion = motionOf(selected);
  $('motion').value = motion?.kind ?? '';
  $('motion').disabled = !canMove;
  $('no-motion').hidden = canMove;
  $('speed-row').hidden = !motion;
  $('speed').value = doc.motion.speed;
  const factor = 2 ** (doc.motion.speed / 2);
  $('speed-value').textContent = `${factor.toFixed(factor < 1 ? 2 : 1).replace(/\.?0+$/, '')}×`;
}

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
  if (doc.mode === 'split' && doc.roots.includes(id)) {
    if (on) selected = { doc, root: id };
    else if (selected.root === id) selected = stickersOf(doc)[0] ?? selected;
    drawTray();
    if (!stickersOf(doc).length) { current = null; showPlaceholder('No stickers turned on. Tick one in the list.'); return; }
  }
  render();
}

function optionsChanged() {
  $('outline-value').textContent = options.outline ? `${options.outline} px` : 'Off';
  try { localStorage.setItem('peel', JSON.stringify(options)); } catch { /* not essential */ }
  if (selected) render();
}

$('outline').value = options.outline;
$('outline-color').value = options.outlineColor;
$('shadow').checked = options.shadow;
$('outline').addEventListener('input', e => { options.outline = +e.target.value; optionsChanged(); });
$('outline-color').addEventListener('input', e => { options.outlineColor = e.target.value; optionsChanged(); });
$('shadow').addEventListener('change', e => { options.shadow = e.target.checked; optionsChanged(); });
$('clean').checked = options.clean;
$('clean').addEventListener('change', e => { options.clean = e.target.checked; optionsChanged(); });
optionsChanged();

$('motion').addEventListener('change', e => { selected.doc.motion.kind = e.target.value; drawMotion(); drawSteps(); render(); });
$('speed').addEventListener('input', e => { selected.doc.motion.speed = +e.target.value; drawMotion(); render(); });

document.querySelectorAll('input[name=mode]').forEach(input => input.addEventListener('change', () => {
  const { doc } = selected;
  doc.mode = input.value;
  select(stickersOf(doc)[0] ?? { doc, root: doc.roots[0] });
}));
document.querySelectorAll('input[name=chat]').forEach(input => input.addEventListener('change', () => { $('stage').dataset.chat = input.value; }));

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
  if (file) save(file, file.name);
}));

$('download-all').addEventListener('click', () => busy($('download-all'), async () => {
  const used = new Set();
  const files = [];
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
  for (const file of made) {
    if (!file) continue;
    const [, stem, ext] = file.name.match(/^(.*)(\.\w+)$/);
    let name = file.name;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${stem} ${n}${ext}`;
    used.add(name.toLowerCase());
    files.push({ name, bytes: new Uint8Array(await file.arrayBuffer()) });
  }
  save(zip(files), docs.length === 1 ? fileName({ doc: docs[0], root: null }, 'zip') : 'stickers.zip');
}));

const canShare = (() => { try { return navigator.canShare?.({ files: [new File([''], 'a.png', { type: 'image/png' })] }) ?? false; } catch { return false; } })();
$('share').hidden = !canShare;
$('share').addEventListener('click', async () => {
  const file = await currentFile();
  if (file) navigator.share({ files: [file] }).catch(() => {}); // closing the share sheet isn't an error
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
