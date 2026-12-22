// Doing things right on the preview: painting parts, dragging them the way they should go, and moving what a sticker wears.
// This finds out what someone is doing. The page draws it, at every step, from pieces it already has.

/**
 * @param stage   what the preview lies on
 * @param canvas  the preview
 * @param layer   an element that lies exactly over it, holding .hold (the frame), with '.grow' and '.off' (its buttons)
 * @param view    () => { at, things } or null: a matrix from the artwork to the preview, and what can be picked up
 * @param solid   (x, y) on the preview => whether there's any sticker there
 * @param eager   () => whether someone asked to paint, so that a finger paints right away. Otherwise it could be the start of a scroll
 * @param soon    called as soon as someone might be about to do something with the artwork
 * @param pick    called with an id when something is clicked, or null for a click beside everything
 * @param tap     called with a point on the preview when the artwork itself is clicked
 * @param paint   { start, move, end }, called with points on the preview while someone paints on the artwork
 * @param moving  called at every step with { id, dx, dy, grow, turn, at } since it was picked up at the point `at`, on the preview's scale
 * @param moved   the same, once it's let go
 */
export function makeHands({ stage, canvas, layer, view, solid, eager, soon, pick, tap, paint, moving, moved, remove }) {
  const frame = layer.querySelector('.hold');
  let thing = null; // { id, x, y, w, h, turn, hit, pending } on the preview
  let change = null; // what's been done to it since it was picked up
  let grip = null;
  let press = null; // a press on something that isn't framed yet, or on the artwork
  const pointers = new Map();
  const NONE = { dx: 0, dy: 0, grow: 1, turn: 0 };

  const perPixel = () => canvas.width / (canvas.clientWidth || 1);
  const onSheet = e => { const r = canvas.getBoundingClientRect(); return [((e.clientX - r.left) * canvas.width) / r.width, ((e.clientY - r.top) * canvas.height) / r.height]; };

  function layout() {
    Object.assign(layer.style, { left: `${canvas.offsetLeft}px`, top: `${canvas.offsetTop}px`, width: `${canvas.clientWidth}px`, height: `${canvas.clientHeight}px` });
    frame.hidden = !thing;
    if (!thing) return;
    const s = 1 / perPixel();
    const { dx, dy, grow, turn } = (!thing.hit && change) || NONE;
    const [w, h] = [Math.max(40, thing.w * grow * s), Math.max(40, thing.h * grow * s)];
    frame.classList.toggle('part', !!thing.hit);
    Object.assign(frame.style, { width: `${w}px`, height: `${h}px`, transform: `translate(${(thing.x + dx) * s - w / 2}px, ${(thing.y + dy) * s - h / 2}px) rotate(${thing.turn + turn}rad)` });
  }
  new ResizeObserver(layout).observe(canvas);

  function start(id, point, kind) {
    pointers.set(id, point);
    change ??= { ...NONE };
    grip = { kind, from: { ...change }, points: new Map(pointers), moved: grip?.moved ?? false, at: grip?.at ?? point };
    layer.classList.add('busy');
  }

  function follow() {
    const { from, points, kind } = grip;
    const ids = [...points.keys()].filter(id => pointers.has(id));
    const [a0, a1] = [points.get(ids[0]), pointers.get(ids[0])];
    const next = { ...from };
    const two = ids.length > 1 && !thing.hit;
    if (two || kind === 'grow') {
      // Two fingers measure from each other. The corner handle measures from the middle.
      const middle = [thing.x + from.dx, thing.y + from.dy];
      const [b0, b1] = two ? [points.get(ids[1]), pointers.get(ids[1])] : [middle, middle];
      next.grow = (from.grow * Math.hypot(a1[0] - b1[0], a1[1] - b1[1])) / Math.max(1, Math.hypot(a0[0] - b0[0], a0[1] - b0[1]));
      next.turn = from.turn + Math.atan2(a1[1] - b1[1], a1[0] - b1[0]) - Math.atan2(a0[1] - b0[1], a0[0] - b0[0]);
      if (two) {
        next.dx += (a1[0] + b1[0] - a0[0] - b0[0]) / 2;
        next.dy += (a1[1] + b1[1] - a0[1] - b0[1]) / 2;
      }
    } else {
      next.dx += a1[0] - a0[0];
      next.dy += a1[1] - a0[1];
    }
    if (!thing.hit) {
      // Keep it within reach: its middle stays on the preview.
      next.dx = Math.min(canvas.width - thing.x, Math.max(-thing.x, next.dx));
      next.dy = Math.min(canvas.height - thing.y, Math.max(-thing.y, next.dy));
      next.grow = Math.min(thing.most, Math.max(thing.least, next.grow));
    }
    if (Math.hypot(a1[0] - a0[0], a1[1] - a0[1]) > 3 * perPixel()) grip.moved = true;
    if (!grip.moved) return;
    change = next;
    moving({ id: thing.id, at: grip.at, resizing: kind === 'grow' || two, ...change });
    layout();
  }

  function finish(e) {
    if (!pointers.delete(e.pointerId) || !grip) return;
    if (pointers.size) { grip = { kind: 'move', from: { ...change }, points: new Map(pointers), moved: grip.moved, at: grip.at }; return; }
    const done = grip.moved && { id: thing.id, at: grip.at, ...change };
    const resizing = grip.kind === 'grow';
    grip = null;
    change = null;
    layer.classList.remove('busy');
    if (done) moved({ ...done, resizing, turn: Math.atan2(Math.sin(done.turn), Math.cos(done.turn)) });
    layout();
  }

  /** The thing under a point: what's worn first, because it lies on top, and small ones before large ones, which are easier to get at. */
  function under(e) {
    const seen = view();
    if (!seen) return null;
    const [x, y] = onSheet(e);
    const [a, b, c, d, tx, ty] = seen.at;
    const det = a * d - b * c;
    const [px, py] = [(d * (x - tx) - c * (y - ty)) / det, (a * (y - ty) - b * (x - tx)) / det];
    return seen.things.filter(p => {
      if (p.hit) return p.hit(px, py);
      const [ox, oy] = [px - p.x, py - p.y];
      const [cos, sin] = [Math.cos(p.turn), Math.sin(p.turn)];
      return Math.abs(ox * cos + oy * sin) < p.w / 2 && Math.abs(oy * cos - ox * sin) < p.h / 2;
    }).sort((p, q) => (p.hit ? 1 : 0) - (q.hit ? 1 : 0) || p.w * p.h - q.w * q.h)[0] ?? null;
  }

  function begin(e, painting) {
    const at = onSheet(e);
    press = { id: e.pointerId, down: at, last: at, artwork: true, painting };
    if (painting) paint.start(at);
  }

  stage.addEventListener('pointerdown', e => {
    if (e.button || grip || press) return;
    const onBar = e.target.closest('button, label, .hold, .stage-bar, .chat');
    if (eager() && !onBar) { e.preventDefault(); begin(e, true); return; }
    if (e.target !== canvas) return;
    if (e.pointerType === 'touch') { if (!thing) soon(); return; } // wait for the tap
    const hit = under(e);
    if (hit) {
      e.preventDefault();
      const at = onSheet(e);
      press = { id: e.pointerId, down: at, last: at };
      pick(hit.id);
    } else if (solid(...onSheet(e))) {
      e.preventDefault();
      soon();
      begin(e, false);
    } else pick(null);
  });
  canvas.addEventListener('click', e => {
    if (e.pointerType !== 'touch' || eager()) return;
    const hit = under(e);
    if (hit) return pick(hit.id);
    solid(...onSheet(e)) ? tap(onSheet(e)) : pick(null);
  });
  frame.addEventListener('pointerdown', e => {
    if (e.button || press || e.target.closest('.off')) return;
    e.preventDefault();
    frame.focus({ preventScroll: true });
    // As long as a new part hasn't been dragged anywhere, there may be more of it to paint.
    if (thing.pending && !thing.on(...onSheet(e))) { begin(e, false); return; }
    start(e.pointerId, onSheet(e), e.target.closest('.grow') ? 'grow' : 'move');
  });
  addEventListener('pointermove', e => {
    if (press?.id === e.pointerId) {
      press.last = onSheet(e);
      if (press.artwork && !press.painting && Math.hypot(press.last[0] - press.down[0], press.last[1] - press.down[1]) > 4 * perPixel()) {
        press.painting = true;
        paint.start(press.down);
      }
      if (press.painting) for (const one of e.getCoalescedEvents?.() ?? [e]) paint.move(onSheet(one));
    }
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, onSheet(e));
    if (grip) follow();
  });
  const release = e => {
    if (press?.id === e.pointerId) {
      const { artwork, painting, down } = press;
      press = null;
      if (painting) paint.end(e.type !== 'pointerup');
      else if (artwork && e.type === 'pointerup') tap(down);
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
      if (next) frame.setAttribute('aria-label', `${label}. Arrow keys move it, plus and minus resize it, ${next.hit ? '' : 'comma and full stop turn it, '}Delete removes it.`);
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
