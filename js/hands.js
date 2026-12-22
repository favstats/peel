// Picking up, moving, resizing and turning the things a sticker wears, right on the preview.
// While something is held, only the page moves it around, so it keeps up with the pointer. The sticker is redrawn once it's put down.

const SMALLEST = 0.25;
const LARGEST = 4;

/**
 * @param canvas  the preview
 * @param layer   an element that lies exactly over it, holding .hold (the frame), .grow and '.off' (its buttons) and a canvas for the piece
 * @param view    () => { at, places } for the picture on show, or null
 * @param pick    called with an item's id when it's clicked, or null for a click beside everything
 * @param lift    async id => the sticker without that item, and the item by itself
 * @param paint   draws a bitmap on the preview
 * @param moved   called with { id, dx, dy, scale, turn }: how much to change the item by
 */
export function makeHands({ canvas, layer, view, pick, lift, paint, moved, remove }) {
  const frame = layer.querySelector('.hold');
  const piece = layer.querySelector('canvas');
  let item = null; // { id, x, y, w, h, turn, unit } on the sheet, as last drawn
  let now = null; // the same while it's being moved
  let ready = null; // { base, piece, margin } for picking it up
  let round = 0;
  let grip = null;
  const pointers = new Map();

  const perPixel = () => canvas.width / (canvas.clientWidth || 1);
  const onSheet = e => { const r = canvas.getBoundingClientRect(); return [((e.clientX - r.left) * canvas.width) / r.width, ((e.clientY - r.top) * canvas.height) / r.height]; };

  function layout() {
    layer.hidden = !item || canvas.hidden;
    if (layer.hidden) return;
    Object.assign(layer.style, { left: `${canvas.offsetLeft}px`, top: `${canvas.offsetTop}px`, width: `${canvas.clientWidth}px`, height: `${canvas.clientHeight}px` });
    const s = 1 / perPixel();
    const { x, y, w, h, turn } = now ?? item;
    const [fw, fh] = [Math.max(40, w * s), Math.max(40, h * s)];
    Object.assign(frame.style, { width: `${fw}px`, height: `${fh}px`, transform: `translate(${x * s - fw / 2}px, ${y * s - fh / 2}px) rotate(${turn}rad)` });
    if (!ready) return;
    const grown = w / item.w;
    const [pw, ph] = [(item.w + ready.margin * 2) * grown * s, (item.h + ready.margin * 2) * grown * s];
    Object.assign(piece.style, { width: `${pw}px`, height: `${ph}px`, transform: `translate(${x * s - pw / 2}px, ${y * s - ph / 2}px) rotate(${turn}rad)` });
  }
  new ResizeObserver(layout).observe(canvas);

  const onPage = ({ x, y, w }) => { const s = 1 / perPixel(); return { x: canvas.offsetLeft + x * s, y: canvas.offsetTop + y * s, w: w * s }; };

  /** A sticker is always as large as it can be, so its size changes when something is put elsewhere. It glides there. */
  function glide(from, to) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const s = from.w / to.w;
    for (const node of [canvas, layer]) {
      const [x, y] = [from.x - node.offsetLeft - (to.x - node.offsetLeft) * s, from.y - node.offsetTop - (to.y - node.offsetTop) * s];
      node.animate([{ transformOrigin: '0 0', transform: `translate(${x}px, ${y}px) scale(${s})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: 260, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1.15)' });
    }
  }

  const forget = () => { ready?.base.close(); ready?.piece.close(); ready = null; round++; };

  async function prepare() {
    forget();
    const mine = round;
    const result = await lift(item.id).catch(() => null);
    if (mine !== round || !result) { result?.base.close(); result?.piece.close(); return; }
    ready = result;
    piece.width = result.piece.width;
    piece.height = result.piece.height;
    piece.getContext('2d').drawImage(result.piece, 0, 0);
    if (grip) raise();
  }

  function raise() {
    if (!ready || !grip.moved || layer.classList.contains('up')) return;
    paint(ready.base);
    layout();
    layer.classList.add('up');
  }

  function start(e, kind) {
    pointers.set(e.pointerId, onSheet(e));
    now ??= { ...item };
    grip = { kind, from: { ...now }, points: new Map(pointers), moved: grip?.moved ?? false };
    layer.classList.add('busy');
  }

  function follow(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, onSheet(e));
    if (!grip) return;
    const { from, points, kind } = grip;
    const ids = [...points.keys()].filter(id => pointers.has(id));
    const [a0, a1] = [points.get(ids[0]), pointers.get(ids[0])];
    let grow = 1;
    let turn = 0;
    if (ids.length > 1 || kind === 'grow') {
      // Two fingers measure from each other. The corner handle measures from the middle.
      const [b0, b1] = ids.length > 1 ? [points.get(ids[1]), pointers.get(ids[1])] : [[from.x, from.y], [from.x, from.y]];
      grow = Math.hypot(a1[0] - b1[0], a1[1] - b1[1]) / Math.max(1, Math.hypot(a0[0] - b0[0], a0[1] - b0[1]));
      turn = Math.atan2(a1[1] - b1[1], a1[0] - b1[0]) - Math.atan2(a0[1] - b0[1], a0[0] - b0[0]);
      now.x = from.x + (a1[0] + b1[0] - a0[0] - b0[0]) / 2;
      now.y = from.y + (a1[1] + b1[1] - a0[1] - b0[1]) / 2;
      if (ids.length < 2) { now.x = from.x; now.y = from.y; }
    } else {
      now.x = from.x + a1[0] - a0[0];
      now.y = from.y + a1[1] - a0[1];
    }
    const most = (LARGEST / item.scale) * item.w;
    const least = (SMALLEST / item.scale) * item.w;
    const w = Math.min(most, Math.max(least, from.w * grow));
    now.h = from.h * (w / from.w);
    now.w = w;
    now.turn = from.turn + turn;
    // Keep it within reach: its middle stays on the preview.
    now.x = Math.min(canvas.width, Math.max(0, now.x));
    now.y = Math.min(canvas.height, Math.max(0, now.y));
    if (Math.hypot(a1[0] - a0[0], a1[1] - a0[1]) > 3 * perPixel()) grip.moved = true;
    raise();
    layout();
  }

  function finish(e) {
    if (!pointers.delete(e.pointerId) || !grip) return;
    if (pointers.size) { grip = { kind: 'move', from: { ...now }, points: new Map(pointers), moved: grip.moved }; return; }
    const { moved: changed } = grip;
    grip = null;
    layer.classList.remove('busy');
    if (!changed) { now = null; layout(); return; }
    const turn = now.turn - item.turn;
    moved({ id: item.id, dx: (now.x - item.x) / item.unit, dy: (now.y - item.y) / item.unit, scale: now.w / item.w, turn: Math.atan2(Math.sin(turn), Math.cos(turn)) });
  }

  /** The item under a point, preferring small ones, which are otherwise hard to get at. */
  function under(e) {
    const seen = view();
    if (!seen) return null;
    const [x, y] = onSheet(e);
    const [a, b, c, d, tx, ty] = seen.at;
    const det = a * d - b * c;
    const [px, py] = [(d * (x - tx) - c * (y - ty)) / det, (a * (y - ty) - b * (x - tx)) / det];
    return seen.places.filter(p => {
      const [ox, oy] = [px - p.x, py - p.y];
      const [cos, sin] = [Math.cos(p.turn), Math.sin(p.turn)];
      return Math.abs(ox * cos + oy * sin) < p.w / 2 && Math.abs(oy * cos - ox * sin) < p.h / 2;
    }).sort((p, q) => p.w * p.h - q.w * q.h)[0] ?? null;
  }

  let waiting = null; // a press on something that has to stop moving first
  canvas.addEventListener('pointerdown', e => {
    if (e.button || grip) return;
    const hit = under(e);
    if (e.pointerType === 'touch') return; // could be the start of a scroll, so wait for the tap
    pick(hit?.id ?? null);
    if (!hit) return;
    e.preventDefault();
    if (item?.id === hit.id) start(e, 'move');
    else waiting = e;
  });
  canvas.addEventListener('click', e => { if (e.pointerType === 'touch') pick(under(e)?.id ?? null); });
  canvas.addEventListener('pointermove', e => { if (!grip) canvas.style.cursor = under(e) ? 'grab' : ''; });
  frame.addEventListener('pointerdown', e => {
    if (e.button || e.target.closest('.off')) return;
    e.preventDefault();
    frame.focus({ preventScroll: true });
    start(e, e.target.closest('.grow') ? 'grow' : 'move');
  });
  addEventListener('pointermove', e => { if (waiting?.pointerId === e.pointerId) waiting = e; follow(e); });
  addEventListener('pointerup', e => { if (waiting?.pointerId === e.pointerId) waiting = null; finish(e); });
  addEventListener('pointercancel', e => { waiting = null; finish(e); });
  layer.querySelector('.off').addEventListener('click', () => remove(item.id));
  frame.addEventListener('keydown', e => {
    if (!item || e.target !== frame) return;
    const far = e.shiftKey ? 0.12 : 0.03;
    const change = {
      ArrowLeft: { dx: -far }, ArrowRight: { dx: far }, ArrowUp: { dy: -far }, ArrowDown: { dy: far },
      '+': { scale: 1.08 }, '=': { scale: 1.08 }, '-': { scale: 1 / 1.08 }, ',': { turn: -0.08 }, '.': { turn: 0.08 },
    }[e.key];
    if (change) { e.preventDefault(); moved({ id: item.id, dx: 0, dy: 0, scale: 1, turn: 0, ...change }); }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(item.id); }
  });

  return {
    get holding() { return !!grip; },
    /** Frames an item after the sticker was drawn, or nothing. */
    frame(place, at, scale, label) {
      const before = now && place?.id === item?.id ? onPage(now) : null;
      now = null;
      layer.classList.remove('up');
      if (!place) { item = null; forget(); layout(); return; }
      item = { id: place.id, x: place.x * at[0] + at[4], y: place.y * at[3] + at[5], w: place.w * at[0], h: place.h * at[3], turn: place.turn, unit: place.unit * at[0], scale };
      frame.setAttribute('aria-label', `${label}. Arrow keys move it, plus and minus resize it, comma and full stop turn it, Delete removes it.`);
      layout();
      if (before) glide(before, onPage(item));
      prepare();
      if (waiting) { start(waiting, 'move'); waiting = null; }
    },
  };
}
