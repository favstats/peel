// Things that float about a sticker: confetti, hearts, bats and so on.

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
  bats: {
    count: 9,
    draw(ctx, p, t, w, h) {
      const flap = Math.sin(TAU * (t * 4 * p.beats + p.d));
      const r = 20 + p.b * 16;
      ctx.translate((0.06 + p.a * 0.88) * w + sway(p, t, w * 0.05), (0.05 + p.c * 0.8) * h + Math.sin(TAU * (t + p.d)) * h * 0.035);
      ctx.rotate(sway(p, t, 0.18));
      ctx.fillStyle = p.i % 2 ? '#3b2a5c' : '#5a3f8c';
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.28);
      for (const s of [1, -1]) {
        const tip = [s * r * 1.35, -r * (0.35 + 0.5 * flap)];
        const back = () => ctx.quadraticCurveTo(s * r * 0.95, r * 0.02, s * r * 0.75, r * (0.3 - 0.15 * flap));
        if (s > 0) { ctx.lineTo(r * 0.2, -r * 0.5); ctx.lineTo(r * 0.28, -r * 0.2); ctx.quadraticCurveTo(r * 0.8, -r * (0.35 + 0.6 * flap), ...tip); back(); ctx.quadraticCurveTo(r * 0.4, r * 0.05, 0, r * 0.45); }
        else { ctx.quadraticCurveTo(-r * 0.4, r * 0.05, -r * 0.75, r * (0.3 - 0.15 * flap)); ctx.quadraticCurveTo(-r * 0.95, r * 0.02, ...tip); ctx.quadraticCurveTo(-r * 0.8, -r * (0.35 + 0.6 * flap), -r * 0.28, -r * 0.2); ctx.lineTo(-r * 0.2, -r * 0.5); }
      }
      ctx.closePath();
      ctx.stroke();
      ctx.fill();
    },
  },
  petals: {
    count: 16,
    draw(ctx, p, t, w, h) {
      const fall = wrap(p.b + t);
      ctx.translate(p.a * w + sway(p, t, w * 0.07), fall * (h + 60) - 30);
      ctx.rotate(TAU * p.c + sway(p, t, 1));
      ctx.scale(1, 0.55 + 0.4 * Math.cos(TAU * (p.d + t * p.beats)));
      const r = 13 + p.d * 7;
      ctx.beginPath();
      ctx.moveTo(0, r);
      ctx.bezierCurveTo(-r * 1.1, r * 0.2, -r * 0.8, -r, -r * 0.12, -r * 0.8);
      ctx.lineTo(0, -r * 0.55);
      ctx.lineTo(r * 0.12, -r * 0.8);
      ctx.bezierCurveTo(r * 0.8, -r, r * 1.1, r * 0.2, 0, r);
      ctx.fillStyle = ['#ffb3cf', '#ff9ec2', '#ffd3e2'][p.i % 3];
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
