// The silly bits: things to wear, and things that float about.
import { makeCanvas } from './raster.js';

const TAU = Math.PI * 2;
const PARTY = ['#ff4d6d', '#ffb703', '#3ddc97', '#4cc9f0', '#9b5de5', '#ff8fab'];

/** The same "random" numbers every time, so a sticker looks the same in the preview and the download. */
function dice(seed) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- Things that float about ----------

const heart = (ctx, r) => {
  ctx.beginPath();
  ctx.moveTo(0, r * 0.9);
  ctx.bezierCurveTo(-r * 1.5, -r * 0.1, -r * 0.8, -r * 1.15, 0, -r * 0.4);
  ctx.bezierCurveTo(r * 0.8, -r * 1.15, r * 1.5, -r * 0.1, 0, r * 0.9);
};
const twinkle = (ctx, r) => {
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const a = (i * TAU) / 4;
    if (!i) ctx.moveTo(r, 0);
    ctx.quadraticCurveTo(0, 0, Math.cos(a + TAU / 4) * r, Math.sin(a + TAU / 4) * r);
  }
};
const dot = (ctx, r) => { ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); };
const wrap = v => ((v % 1) + 1) % 1;
const sway = (p, t, much) => much * Math.sin(TAU * (t * p.beats + p.c));
/** Fades in and out at the ends of a journey from 0 to 1. */
const comeAndGo = p => Math.min(1, Math.sin(Math.PI * p) * 2.2);

/**
 * Each draws one piece at time t (0..1, looping). `p` holds the piece's own random numbers:
 * a, b, c, d in 0..1, i its number, beats a small whole number.
 */
const SPRINKLES = {
  confetti: {
    count: 34,
    draw(ctx, p, t, w, h) {
      const fall = wrap(p.b + t);
      ctx.translate(p.a * w + sway(p, t, w * 0.04), fall * (h + 50) - 25);
      ctx.rotate(TAU * (p.c + t * (p.i % 2 ? 1 : -1)));
      ctx.scale(1, Math.cos(TAU * (p.d + t * (1 + p.beats))) * 0.85 + 0.15);
      ctx.fillStyle = PARTY[p.i % PARTY.length];
      if (p.i % 3) ctx.fillRect(-14, -8, 28, 16);
      else { dot(ctx, 10); ctx.fill(); }
    },
  },
  hearts: {
    count: 11,
    draw(ctx, p, t, w, h) {
      const rise = wrap(p.b + t);
      ctx.translate(p.a * w + sway(p, t, w * 0.05), h * (1.02 - rise * 1.0));
      ctx.rotate(sway(p, t, 0.25));
      heart(ctx, (13 + p.d * 14) * comeAndGo(rise));
      ctx.fillStyle = ['#ff4d6d', '#ff8fab', '#ff6b9d'][p.i % 3];
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.fill();
    },
  },
  sparkles: {
    count: 14,
    draw(ctx, p, t, w, h) {
      // Spread around the rim, where they don't cover the face.
      const angle = TAU * ((p.i + p.a * 0.7) / 14);
      const out = 0.36 + p.b * 0.12;
      ctx.translate(w * (0.5 + out * Math.cos(angle)), h * (0.5 + out * Math.sin(angle)));
      const shine = Math.max(0, Math.sin(TAU * (t * p.beats + p.c)));
      ctx.rotate(shine * 0.4);
      twinkle(ctx, (17 + p.d * 20) * shine);
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.fillStyle = ['#ffc83d', '#ffe08a', '#ff9ecb'][p.i % 3];
      ctx.fill();
    },
  },
  bubbles: {
    count: 13,
    draw(ctx, p, t, w, h) {
      const rise = wrap(p.b + t);
      ctx.translate(p.a * w + sway(p, t, w * 0.035), h * (1.04 - rise * 1.05));
      const r = (10 + p.d * 18) * Math.min(1, rise * 6) * (rise > 0.94 ? 1 + (rise - 0.94) * 6 : 1);
      ctx.globalAlpha = rise > 0.94 ? (1 - rise) / 0.06 : 1;
      dot(ctx, r);
      ctx.fillStyle = 'rgba(150,215,255,0.35)';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#6cbcf0';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.62, TAU * 0.52, TAU * 0.7);
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 3.5;
      ctx.lineCap = 'round';
      ctx.stroke();
    },
  },
  music: {
    count: 9,
    draw(ctx, p, t, w, h) {
      const rise = wrap(p.b + t);
      ctx.translate(p.a * w + sway(p, t, w * 0.06), h * (0.98 - rise * 0.95));
      ctx.rotate(sway(p, t, 0.3));
      const s = (0.8 + p.d * 0.6) * comeAndGo(rise);
      ctx.scale(s, s);
      const note = () => {
        ctx.beginPath();
        ctx.ellipse(-9, 14, 8, 6, -0.4, 0, TAU);
        ctx.moveTo(-2, 14);
        ctx.lineTo(-2, -18);
        if (p.i % 2) { ctx.lineTo(18, -23); ctx.lineTo(18, 9); ctx.moveTo(19, 9); ctx.ellipse(11, 9, 8, 6, -0.4, 0, TAU); } else ctx.quadraticCurveTo(2, -8, 13, -5);
      };
      ctx.lineJoin = ctx.lineCap = 'round';
      const head = () => {
        ctx.beginPath(); ctx.ellipse(-9, 14, 8, 6, -0.4, 0, TAU); ctx.fill();
        if (p.i % 2) { ctx.beginPath(); ctx.ellipse(11, 9, 8, 6, -0.4, 0, TAU); ctx.fill(); }
      };
      note(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 12; ctx.stroke();
      note(); ctx.strokeStyle = ctx.fillStyle = PARTY[p.i % PARTY.length]; ctx.lineWidth = 5; ctx.stroke(); head();
    },
  },
  snow: {
    count: 28,
    draw(ctx, p, t, w, h) {
      const fall = wrap(p.b + t);
      ctx.translate(p.a * w + sway({ ...p, beats: 1 }, t, w * 0.05), fall * (h + 30) - 15);
      dot(ctx, 4 + p.d * 7);
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#a9d3f5';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fill();
    },
  },
};

export const EXTRAS = [...Object.keys(SPRINKLES), 'rainbow'];
export const floats = extras => (extras ?? []).filter(e => e in SPRINKLES);

/** Draws the floating pieces for time t. Two thirds go behind the artwork, the rest in front. */
export function sprinkle(ctx, extras, t, w, h, front) {
  floats(extras).forEach((kind, k) => {
    const { count, draw } = SPRINKLES[kind];
    const roll = dice(kind.length * 977 + k * 31 + 5);
    for (let i = 0; i < count; i++) {
      // Shuffled slots rather than pure chance, so there are no bald patches.
      const p = { i, a: (((i * 7 + 3) % count) + roll()) / count, b: roll(), c: roll(), d: roll(), beats: 1 + (i % 2) };
      if ((i % 3 === 0) !== front) continue;
      ctx.save();
      draw(ctx, p, t, w, h);
      ctx.restore();
    }
  });
}

// ---------- Things to wear ----------
// Drawn on a grid where the head is 1 wide, (0, 0) is where the hat sits, and up is negative.

const fill = (ctx, colour, path) => { ctx.fillStyle = colour; ctx.beginPath(); path(); ctx.fill(); };
const round = (ctx, colour, x, y, r) => fill(ctx, colour, () => ctx.arc(x, y, r, 0, TAU));

function ear(ctx, side, outer, inner, tall) {
  ctx.save();
  ctx.scale(side, 1);
  const shape = k => {
    if (tall) ctx.ellipse(0, -0.42, 0.15 * k, 0.5 * k, 0, 0, TAU);
    else { ctx.moveTo(-0.22 * k, 0.12); ctx.quadraticCurveTo(-0.06 * k, -0.34 * k, 0.1 * k, -0.4 * k); ctx.quadraticCurveTo(0.25 * k, -0.2 * k, 0.24 * k, 0.12); }
  };
  fill(ctx, outer, () => shape(1));
  fill(ctx, inner, () => shape(0.58));
  ctx.restore();
}

export const OUTFITS = {
  party: {
    tall: 1.05,
    draw(ctx) {
      const cone = () => { ctx.moveTo(-0.33, 0.05); ctx.lineTo(0, -0.82); ctx.lineTo(0.33, 0.05); ctx.quadraticCurveTo(0, 0.16, -0.33, 0.05); };
      fill(ctx, '#9b5de5', cone);
      ctx.save();
      ctx.beginPath(); cone(); ctx.clip();
      ctx.lineWidth = 0.1;
      ['#ffb703', '#4cc9f0', '#ff8fab'].forEach((c, i) => { ctx.strokeStyle = c; ctx.beginPath(); ctx.moveTo(-0.5, -0.02 - i * 0.24); ctx.lineTo(0.5, -0.22 - i * 0.24); ctx.stroke(); });
      ctx.restore();
      for (const [x, y] of [[0, -0.86], [-0.08, -0.8], [0.08, -0.8], [-0.05, -0.93], [0.06, -0.92]]) round(ctx, '#ffd84d', x, y, 0.075);
    },
  },
  santa: {
    tall: 0.85,
    draw(ctx) {
      fill(ctx, '#e63946', () => { ctx.moveTo(-0.4, 0); ctx.quadraticCurveTo(-0.3, -0.66, 0.14, -0.64); ctx.quadraticCurveTo(0.5, -0.58, 0.6, -0.16); ctx.quadraticCurveTo(0.42, -0.36, 0.34, -0.3); ctx.lineTo(0.4, 0); });
      fill(ctx, '#c52233', () => { ctx.moveTo(0.34, -0.3); ctx.quadraticCurveTo(0.24, -0.36, 0.16, -0.46); ctx.quadraticCurveTo(0.24, -0.2, 0.3, 0); ctx.lineTo(0.4, 0); });
      round(ctx, '#ffffff', 0.6, -0.12, 0.11);
      ctx.strokeStyle = '#ffffff'; ctx.lineCap = 'round'; ctx.lineWidth = 0.19;
      ctx.beginPath(); ctx.moveTo(-0.38, 0.02); ctx.quadraticCurveTo(0, 0.1, 0.38, 0.02); ctx.stroke();
      ctx.strokeStyle = '#dbe7f3'; ctx.lineWidth = 0.03;
      ctx.beginPath(); ctx.moveTo(-0.34, 0.08); ctx.quadraticCurveTo(0, 0.16, 0.34, 0.08); ctx.stroke();
    },
  },
  crown: {
    tall: 0.62,
    draw(ctx) {
      fill(ctx, '#ffc42e', () => { ctx.moveTo(-0.38, 0.06); ctx.lineTo(-0.42, -0.36); ctx.lineTo(-0.2, -0.16); ctx.lineTo(0, -0.48); ctx.lineTo(0.2, -0.16); ctx.lineTo(0.42, -0.36); ctx.lineTo(0.38, 0.06); ctx.quadraticCurveTo(0, 0.14, -0.38, 0.06); });
      fill(ctx, '#f0a10b', () => { ctx.moveTo(-0.385, -0.02); ctx.quadraticCurveTo(0, 0.06, 0.385, -0.02); ctx.lineTo(0.38, 0.06); ctx.quadraticCurveTo(0, 0.14, -0.38, 0.06); });
      for (const [x, y, c] of [[-0.42, -0.38, '#ff4d6d'], [0, -0.5, '#4cc9f0'], [0.42, -0.38, '#ff4d6d'], [0, -0.1, '#ff4d6d'], [-0.21, -0.06, '#4cc9f0'], [0.21, -0.06, '#4cc9f0']]) round(ctx, c, x, y, 0.055);
    },
  },
  cat: { tall: 0.5, pair: 0.62, behind: true, draw(ctx, side) { ear(ctx, side, '#4b3f52', '#ff9ecb', false); } },
  bunny: { tall: 1, pair: 0.36, behind: true, draw(ctx, side) { ear(ctx, side, '#ffffff', '#ffb8d2', true); } },
  bow: {
    tall: 0.4, aside: 0.5,
    draw(ctx) {
      for (const s of [-1, 1]) {
        ctx.save(); ctx.scale(s, 1);
        fill(ctx, '#ff5d8f', () => { ctx.moveTo(0, 0); ctx.bezierCurveTo(0.12, -0.26, 0.42, -0.32, 0.4, -0.02); ctx.bezierCurveTo(0.42, 0.26, 0.12, 0.2, 0, 0); });
        fill(ctx, '#e23e74', () => { ctx.moveTo(0.02, 0); ctx.bezierCurveTo(0.14, -0.08, 0.24, -0.08, 0.28, -0.02); ctx.bezierCurveTo(0.22, 0.06, 0.12, 0.06, 0.02, 0); });
        ctx.restore();
      }
      round(ctx, '#ff8fb3', 0, 0, 0.1);
    },
  },
  flower: {
    tall: 0.35, aside: 0.45,
    draw(ctx) {
      for (let i = 0; i < 6; i++) round(ctx, i % 2 ? '#ffffff' : '#fff0f6', Math.cos((i * TAU) / 6) * 0.17, Math.sin((i * TAU) / 6) * 0.17, 0.125);
      round(ctx, '#ffc42e', 0, 0, 0.115);
    },
  },
};

/** Finds the top of the head: the outline's height above the middle, and which way it leans there. */
function headOf(canvas) {
  const { width: w, height: h } = canvas;
  const { data } = canvas.getContext('2d').getImageData(0, 0, w, h);
  const tops = new Float32Array(w).fill(h);
  let sum = 0;
  let mass = 0;
  let first = h;
  for (let y = 0; y < h; y++) {
    if (y > first + (h - first) * 0.5) break;
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] < 128) continue;
      if (first === h) first = y;
      if (tops[x] === h) tops[x] = y;
      sum += x;
      mass++;
    }
  }
  if (!mass) return null;
  /** Typical top around a point, so a hair, an ear or a stem doesn't lift the hat. */
  const topAt = (at, reach) => {
    const near = [];
    for (let x = Math.max(0, Math.round(at - reach)); x <= Math.min(w - 1, at + reach); x++) if (tops[x] < h) near.push(tops[x]);
    return near.length ? near.sort((a, b) => a - b)[near.length >> 1] : null;
  };
  return { x: sum / mass, topAt, width: mass / (h - first) / 0.5 };
}

/** Puts something on every frame's head. All frames stay the same size, with room added where needed. */
export function dress(canvases, outfit) {
  const wear = OUTFITS[outfit];
  if (!wear) return canvases;
  const { width: w, height: h } = canvases[0];
  const heads = canvases.map(headOf);
  const width = heads.find(Boolean)?.width ?? w;
  // Wide drawings are mostly head. Tall ones have it on a narrow body, which a hat should cover.
  const size = Math.min(h * 0.55, width * Math.max(0.6, Math.min(0.95, 0.42 + (0.14 * h) / w))) * (wear.aside ? 0.78 : 1);
  const plans = heads.map(head => {
    if (!head) return [];
    const spots = wear.pair ? [-1, 1].map(s => [head.x + s * Math.min(wear.pair * size, width * 0.36), s]) : [[head.x + (wear.aside ?? 0) * size, 1]];
    return spots.map(([x, side]) => {
      const y = head.topAt(x, size * (wear.pair || wear.aside ? 0.12 : 0.36)) ?? head.topAt(head.x, w) ?? 0;
      const before = head.topAt(x - size * 0.35, size * 0.12) ?? y;
      const after = head.topAt(x + size * 0.35, size * 0.12) ?? y;
      const lean = Math.max(-0.45, Math.min(0.45, Math.atan2(after - before, size * 0.7)));
      return { x, y: y + size * (wear.behind ? 0.06 : wear.aside ? 0.08 : 0.04), lean: wear.pair ? lean * 0.6 : wear.aside ? lean * 0.5 + 0.2 : lean * 0.7 - 0.06, side };
    });
  });
  const all = plans.flat();
  if (!all.length) return canvases;
  const above = Math.max(0, Math.ceil(Math.max(...all.map(p => size * (wear.tall + 0.08) - p.y))));
  const left = Math.max(0, Math.ceil(Math.max(...all.map(p => size * 0.72 - p.x))));
  const right = Math.max(0, Math.ceil(Math.max(...all.map(p => p.x + size * 0.72 - w))));
  return canvases.map((canvas, i) => {
    const ctx = makeCanvas(w + left + right, h + above, true);
    const put = () => plans[i].forEach(({ x, y, lean, side }) => {
      ctx.save();
      ctx.translate(x + left, y + above);
      ctx.rotate(lean);
      ctx.scale(size, size);
      wear.draw(ctx, side);
      ctx.restore();
    });
    if (wear.behind) put();
    ctx.drawImage(canvas, left, above);
    if (!wear.behind) put();
    return ctx.canvas;
  });
}
