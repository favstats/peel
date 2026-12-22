// Draws a sticker from its pieces at the screen's own pace, so that whatever someone does to it shows at once.
import { drawPuppet, gridFor } from './puppet.js';
import { shapeOf, cellAt } from './shape.js';

export const PAD = 180; // room round the preview, so things can be pulled past its edges

/** Lays a canvas over the preview, with room all round. */
export function stretchOver(canvas, { width, height }) {
  const share = side => `${(100 * PAD) / side}%`;
  Object.assign(canvas.style, { left: `-${share(width)}`, top: `-${share(height)}`, width: `${100 + (200 * PAD) / width}%`, height: `${100 + (200 * PAD) / height}%` });
}

export function makeLive(canvas, preview) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const began = new Map(); // when each thing started its movement
  let request = 0;
  let puppet = null;
  let all = [];
  let look = null;
  let speed = 1;
  let hand = null; // id of what's being held
  let still = () => false; // whether everything should hold still, so that it can be painted on

  function beat(seconds, since = 0) {
    if (still()) return 0;
    const rounds = ((performance.now() - since) / 1000 / seconds) * speed;
    if (calm.matches && rounds >= 1) return 0; // shows what was picked once, and then rests
    return ((rounds % 1) + 1) % 1;
  }

  function draw() {
    puppet.parts = look.parts.map(part => ({ ...part, since: began.get(part.id), pulling: part.id === hand && !!(part.dx || part.dy), how: still() ? '' : part.how }));
    puppet.items = all.filter(item => {
      const now = look.items.find(i => i.id === item.id);
      if (!now) return false;
      // Pieces were cut out before the latest changes, so those are added here.
      item.how = now.off ? '' : now.how;
      item.since = began.get(item.id);
      item.places = item.first.map(place => place && moved(place, item.was, now));
      return true;
    });
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawPuppet(ctx, puppet, { beat, held: hand });
  }

  function run() {
    draw();
    request = requestAnimationFrame(run);
  }

  const self = {
    get on() { return !!puppet; },
    get puppet() { return puppet; },
    show(next, nextLook, rate) {
      cancelAnimationFrame(request);
      puppet = next;
      puppet.offset = PAD;
      all = puppet.all ??= puppet.items;
      all.forEach(item => { item.first ??= item.places; });
      look = nextLook;
      speed = rate;
      preview.width = puppet.width; // also clears it
      preview.height = puppet.height;
      canvas.width = puppet.width + PAD * 2;
      canvas.height = puppet.height + PAD * 2;
      stretchOver(canvas, puppet);
      canvas.hidden = false;
      run();
    },
    hide() {
      cancelAnimationFrame(request);
      puppet = null;
      canvas.hidden = true;
    },
    hold(id) { hand = id; },
    /** `when` says whether everything should hold still. */
    rest(when) { still = when; },
    /** Starts something's movement from the beginning, or from a share of the way through. */
    begin(id, seconds = 1, share = 0) { began.set(id, performance.now() - (share * seconds * 1000) / speed); },
    /** Where things are now, in units of the artwork. */
    things() {
      if (!puppet) return [];
      draw();
      return [...puppet.items.map(i => i.places[0]).filter(Boolean), ...look.parts.map(part => partThing(part, puppet)).filter(Boolean)];
    },
    solid: (x, y) => canvas.getContext('2d').getImageData(Math.round(x + PAD), Math.round(y + PAD), 1, 1).data[3] > 200,
  };
  return self;
}

/** A painted part as something that can be picked up, in units of the artwork. */
export function partThing(part, puppet) {
  const grid = puppet && gridFor(puppet, part);
  const shape = grid && shapeOf(grid, part.strokes);
  if (!shape) return null;
  const { left, top, right, bottom } = shape.box;
  const near = 2 * grid.cell;
  return {
    id: part.id, x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: bottom - top, turn: 0,
    hit: (x, y) => [[0, 0], [near, 0], [-near, 0], [0, near], [0, -near]].some(([a, b]) => shape.mask[cellAt(grid, x + a, y + b)]),
  };
}

const moved = (place, was, now) => ({
  ...place,
  x: place.x + (now.dx - was.dx) * place.unit, y: place.y + (now.dy - was.dy) * place.unit,
  w: (place.w * now.scale) / was.scale, h: (place.h * now.scale) / was.scale, turn: place.turn + now.turn - was.turn,
});
