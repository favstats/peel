// Moving things right on the preview: what a sticker wears, and spots of the artwork that move by themselves.
// This finds out what someone is doing. The page draws it, at every step, from pieces it already has.

/**
 * @param canvas  the preview
 * @param layer   an element that lies exactly over it, holding .hold (the frame), with '.grow' and '.off' (its buttons)
 * @param view    () => { at, things } or null: a matrix from the artwork to the preview, and what can be picked up
 * @param solid   (x, y) on the preview => whether there's any sticker there
 * @param eager  () => whether a finger may pull right away. Otherwise it could be the start of a scroll
 * @param soon    called as soon as someone might be about to pull on the artwork
 * @param pick    called with an id when something is clicked, or null for a click beside everything
 * @param tap     called with a point on the preview when the artwork itself is clicked, or pulled on. Returns whether that made a new spot
 * @param moving  called at every step with { id, dx, dy, grow, turn } since it was picked up, on the preview's scale
 * @param moved   the same, once it's let go
 */
export function makeHands({ canvas, layer, view, solid, eager, soon, pick, tap, moving, moved, remove }) {
  const frame = layer.querySelector('.hold');
  let thing = null; // { id, x, y, w, h, turn, round, bends } on the preview
  let change = null; // what's been done to it since it was picked up
  let grip = null;
  let press = null; // a press on something that isn't framed yet
  const pointers = new Map();
  const NONE = { dx: 0, dy: 0, grow: 1, turn: 0 };

  const perPixel = () => canvas.width / (canvas.clientWidth || 1);
  const onSheet = e => { const r = canvas.getBoundingClientRect(); return [((e.clientX - r.left) * canvas.width) / r.width, ((e.clientY - r.top) * canvas.height) / r.height]; };

  function layout() {
    Object.assign(layer.style, { left: `${canvas.offsetLeft}px`, top: `${canvas.offsetTop}px`, width: `${canvas.clientWidth}px`, height: `${canvas.clientHeight}px` });
    frame.hidden = !thing;
    if (!thing) return;
    const s = 1 / perPixel();
    const { dx, dy, grow, turn } = change ?? NONE;
    const [w, h] = [Math.max(40, thing.w * grow * s), Math.max(40, thing.h * grow * s)];
    frame.classList.toggle('round', !!thing.round);
    Object.assign(frame.style, { width: `${w}px`, height: `${h}px`, transform: `translate(${(thing.x + dx) * s - w / 2}px, ${(thing.y + dy) * s - h / 2}px) rotate(${thing.round ? 0 : thing.turn + turn}rad)` });
  }
  new ResizeObserver(layout).observe(canvas);

  function start(id, point, kind) {
    pointers.set(id, point);
    change ??= { ...NONE };
    grip = { kind, from: { ...change }, points: new Map(pointers), moved: grip?.moved ?? false };
    layer.classList.add('busy');
  }

  function follow() {
    const { from, points, kind } = grip;
    const ids = [...points.keys()].filter(id => pointers.has(id));
    const [a0, a1] = [points.get(ids[0]), pointers.get(ids[0])];
    const next = { ...from };
    if (ids.length > 1 || kind === 'grow') {
      // Two fingers measure from each other. The corner handle measures from the middle.
      const middle = [thing.x + from.dx, thing.y + from.dy];
      const [b0, b1] = ids.length > 1 ? [points.get(ids[1]), pointers.get(ids[1])] : [middle, middle];
      next.grow = (from.grow * Math.hypot(a1[0] - b1[0], a1[1] - b1[1])) / Math.max(1, Math.hypot(a0[0] - b0[0], a0[1] - b0[1]));
      next.turn = from.turn + Math.atan2(a1[1] - b1[1], a1[0] - b1[0]) - Math.atan2(a0[1] - b0[1], a0[0] - b0[0]);
      if (ids.length > 1 && !thing.bends) {
        next.dx += (a1[0] + b1[0] - a0[0] - b0[0]) / 2;
        next.dy += (a1[1] + b1[1] - a0[1] - b0[1]) / 2;
      }
    } else {
      next.dx += a1[0] - a0[0];
      next.dy += a1[1] - a0[1];
    }
    // Keep it within reach: its middle stays on the preview.
    next.dx = Math.min(canvas.width - thing.x, Math.max(-thing.x, next.dx));
    next.dy = Math.min(canvas.height - thing.y, Math.max(-thing.y, next.dy));
    next.grow = Math.min(thing.most, Math.max(thing.least, next.grow));
    if (Math.hypot(a1[0] - a0[0], a1[1] - a0[1]) > 3 * perPixel()) grip.moved = true;
    if (!grip.moved) return;
    change = next;
    moving({ id: thing.id, resizing: kind === 'grow' || ids.length > 1, ...change });
    layout();
  }

  function finish(e) {
    if (!pointers.delete(e.pointerId) || !grip) return;
    if (pointers.size) { grip = { kind: 'move', from: { ...change }, points: new Map(pointers), moved: grip.moved }; return; }
    const [done, resizing] = [grip.moved && { id: thing.id, ...change }, grip.kind === 'grow'];
    grip = null;
    change = null;
    layer.classList.remove('busy');
    if (done) moved({ ...done, resizing, turn: Math.atan2(Math.sin(done.turn), Math.cos(done.turn)) });
    layout();
  }

  /** The thing under a point, preferring small ones, which are otherwise hard to get at. */
  function under(e) {
    const seen = view();
    if (!seen) return null;
    const [x, y] = onSheet(e);
    const [a, b, c, d, tx, ty] = seen.at;
    const det = a * d - b * c;
    const [px, py] = [(d * (x - tx) - c * (y - ty)) / det, (a * (y - ty) - b * (x - tx)) / det];
    return seen.things.filter(p => {
      const [ox, oy] = [px - p.x, py - p.y];
      if (p.round) return Math.hypot(ox, oy) < p.w * 0.45;
      const [cos, sin] = [Math.cos(p.turn), Math.sin(p.turn)];
      return Math.abs(ox * cos + oy * sin) < p.w / 2 && Math.abs(oy * cos - ox * sin) < p.h / 2;
    }).sort((p, q) => (p.round ? 1 : 0) - (q.round ? 1 : 0) || p.w * p.h - q.w * q.h)[0] ?? null;
  }

  canvas.addEventListener('pointerdown', e => {
    if (e.button || grip) return;
    if (e.pointerType === 'touch' && !eager()) { if (!thing) soon(); return; } // wait for the tap
    const hit = under(e);
    const at = onSheet(e);
    if (hit) {
      e.preventDefault();
      press = { id: e.pointerId, down: at, last: at };
      pick(hit.id);
    } else if (solid(...at)) {
      e.preventDefault();
      soon();
      press = { id: e.pointerId, down: at, last: at, artwork: true };
    } else pick(null);
  });
  canvas.addEventListener('click', e => {
    if (e.pointerType !== 'touch') return;
    const hit = under(e);
    if (hit) return pick(hit.id);
    solid(...onSheet(e)) ? tap(onSheet(e), false) : pick(null);
  });
  frame.addEventListener('pointerdown', e => {
    if (e.button || e.target.closest('.off')) return;
    e.preventDefault();
    frame.focus({ preventScroll: true });
    start(e.pointerId, onSheet(e), e.target.closest('.grow') ? 'grow' : 'move');
  });
  addEventListener('pointermove', e => {
    if (press?.id === e.pointerId) {
      press.last = onSheet(e);
      if (press.artwork && Math.hypot(press.last[0] - press.down[0], press.last[1] - press.down[1]) > 4 * perPixel()) {
        press.artwork = false;
        tap(press.down, true);
      }
    }
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, onSheet(e));
    if (grip) follow();
  });
  const release = e => {
    if (press?.id === e.pointerId) {
      const { artwork, down } = press;
      press = null;
      if (artwork && e.type === 'pointerup') tap(down, false);
    }
    finish(e);
  };
  addEventListener('pointerup', release);
  addEventListener('pointercancel', release);
  layer.querySelector('.off').addEventListener('click', () => remove(thing.id));
  frame.addEventListener('keydown', e => {
    if (!thing || e.target !== frame) return;
    const far = (e.shiftKey ? 0.06 : 0.015) * canvas.width;
    const by = {
      ArrowLeft: { dx: -far }, ArrowRight: { dx: far }, ArrowUp: { dy: -far }, ArrowDown: { dy: far },
      '+': { grow: 1.08 }, '=': { grow: 1.08 }, '-': { grow: 1 / 1.08 }, ',': { turn: -0.08 }, '.': { turn: 0.08 },
    }[e.key];
    if (by) { e.preventDefault(); moved({ id: thing.id, ...NONE, ...by, keys: true, resizing: !!by.grow }); }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(thing.id); }
  });

  return {
    get holding() { return !!grip; },
    get pressing() { return !!press; },
    layout,
    /** Frames something, or nothing. If it was pressed before it could be framed, it's in hand now. */
    frame(next, label) {
      thing = next;
      if (!grip) change = null;
      if (next) frame.setAttribute('aria-label', `${label}. Arrow keys move it, plus and minus resize it, comma and full stop turn it, Delete removes it.`);
      if (next && press && !press.artwork) {
        const { id, down, last } = press;
        press = null;
        start(id, down, 'move');
        pointers.set(id, last);
        follow();
      }
      layout();
    },
  };
}
