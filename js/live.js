// Draws a sticker from its pieces at the screen's own pace, so that whatever someone does to it shows at once.
import { drawPuppet, spotOf, PART_MOVES } from './puppet.js';

const PAD = 180; // room round the preview, so things can be pulled past its edges

export function makeLive(canvas, preview) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const began = new Map(); // when each thing started its movement
  let request = 0;
  let puppet = null;
  let all = [];
  let look = null;
  let speed = 1;
  let hand = null; // id of what's being held

  function beat(seconds, since = 0) {
    const rounds = ((performance.now() - since) / 1000 / seconds) * speed;
    if (calm.matches && rounds >= 1) return 0; // shows what was picked once, and then rests
    return ((rounds % 1) + 1) % 1;
  }

  function draw() {
    puppet.parts = look.parts.map(part => ({ ...part, since: began.get(part.id), pulling: part.id === hand && !!(part.dx || part.dy) && pulls(part) }));
    puppet.items = all.filter(item => {
      const now = look.items.find(i => i.id === item.id);
      if (!now) return false;
      // Pieces were cut out before the latest changes, so those are added here.
      item.how = now.how;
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
      const share = side => `${(100 * PAD) / side}%`;
      Object.assign(canvas.style, { left: `-${share(puppet.width)}`, top: `-${share(puppet.height)}`, width: `${(100 * canvas.width) / puppet.width}%`, height: `${(100 * canvas.height) / puppet.height}%` });
      canvas.hidden = false;
      run();
    },
    hide() {
      cancelAnimationFrame(request);
      puppet = null;
      canvas.hidden = true;
    },
    hold(id) { hand = id; },
    /** Starts something's movement from the beginning, or from a share of the way through. */
    begin(id, seconds = 1, share = 0) { began.set(id, performance.now() - (share * seconds * 1000) / speed); },
    /** Where things are now, in units of the artwork. */
    things() {
      if (!puppet) return [];
      draw();
      return [...puppet.items.map(i => i.places[0]).filter(Boolean), ...look.parts.map(part => roundThing(part, puppet.size))];
    },
    solid: (x, y) => canvas.getContext('2d').getImageData(Math.round(x + PAD), Math.round(y + PAD), 1, 1).data[3] > 200,
  };
  return self;
}

/** Whether a spot goes somewhere when it's pulled. Others are moved about instead. */
export const pulls = ({ how }) => !how || PART_MOVES[how].pulled !== undefined;

export function roundThing(part, { w, h }) {
  const { cx, cy, r } = spotOf(part, w, h);
  return { id: part.id, x: cx, y: cy, w: r * 1.5, h: r * 1.5, turn: 0, round: true };
}

const moved = (place, was, now) => ({
  ...place,
  x: place.x + (now.dx - was.dx) * place.unit, y: place.y + (now.dy - was.dy) * place.unit,
  w: (place.w * now.scale) / was.scale, h: (place.h * now.scale) / was.scale, turn: place.turn + now.turn - was.turn,
});
