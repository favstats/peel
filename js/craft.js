// Finishes a flat drawing in one of three styles: glossy sticker, puffy toy, or pen doodle.
// A drawing is a list of parts, back to front: { d: path, c: colour, line: width of a stroke, marks: [parts painted on it], metal, soft }.
// Lettering is a part with `letters` instead of a path; see lettering.js.
import { makeCanvas, alphaOf, distanceField, boxBlur } from './raster.js';
import { trace, edges } from './shapes.js';

export const STYLES = ['glossy', 'puffy', 'doodle'];
const INK = '#2a2140';

// ---------- Colour ----------

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const css = ([r, g, b], a = 1) => `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${a})`;
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
/** The same colour in shade: darker and richer, and lavender where it was white. */
const deep = c => [c[0] * c[0] * 0.86, c[1] * c[1] * 0.84, c[2] * c[2] * 0.95].map(v => v / 255);
const WHITE = [255, 255, 255];

// ---------- Drawing one part ----------

const still = points => points;

/** Draws a part's shape in one colour, `extra` pixels fatter all round. */
function paint(ctx, part, k, box, colour, extra = 0, wobble = still) {
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.fillStyle = ctx.strokeStyle = colour;
  if (part.letters) {
    for (const { text, x, y, turn, size } of part.letters) {
      ctx.save();
      ctx.translate((x - box.left) * k, (y - box.top) * k);
      ctx.rotate(turn);
      ctx.font = `${size * k}px ${part.font}`;
      ctx.textAlign = 'center';
      ctx.fillText(text, 0, 0);
      if (extra || part.fat) { ctx.lineWidth = (extra + (part.fat ?? 0) * k) * 2; ctx.strokeText(text, 0, 0); }
      ctx.restore();
    }
    return;
  }
  const path = new Path2D();
  for (const run of trace(part.d)) {
    wobble(run.points, run.closed).forEach(([x, y], i) => path[i ? 'lineTo' : 'moveTo']((x - box.left) * k, (y - box.top) * k));
    if (run.closed) path.closePath();
  }
  if (part.line) {
    ctx.lineWidth = part.line * k + extra * 2;
    ctx.stroke(path);
  } else {
    ctx.fill(path);
    if (extra) { ctx.lineWidth = extra * 2; ctx.stroke(path); }
  }
}

/** Soft light or shade that creeps in from the shape's edge. dx and dy say from which side. */
function creep(ctx, mask, colour, blur, dx, dy) {
  const { width: w, height: h } = mask;
  const outside = makeCanvas(w + 80, h + 80);
  outside.fillRect(0, 0, w + 80, h + 80);
  outside.globalCompositeOperation = 'destination-out';
  outside.drawImage(mask, 40, 40);
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.shadowColor = colour;
  ctx.shadowBlur = blur;
  ctx.shadowOffsetX = w + 200 + dx;
  ctx.shadowOffsetY = dy;
  ctx.drawImage(outside.canvas, -w - 240, -40);
  ctx.restore();
}

function flat(part, k, box, w, h, colour) {
  const ctx = makeCanvas(w, h);
  paint(ctx, part, k, box, colour ?? part.c);
  if (colour) return ctx;
  ctx.globalCompositeOperation = 'source-atop';
  for (const m of part.marks ?? []) paint(ctx, m, k, box, m.c);
  ctx.globalCompositeOperation = 'source-over';
  return ctx;
}

const span = (part, k, box) => { const b = edges([part]); return { x: (b.left - box.left) * k, y: (b.top - box.top) * k, w: (b.right - b.left) * k, h: (b.bottom - b.top) * k }; };

function soft(part, k, box, w, h) {
  const ctx = makeCanvas(w, h);
  for (const run of trace(part.d)) {
    const b = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
    for (const [x, y] of run.points) { b.left = Math.min(b.left, x); b.right = Math.max(b.right, x); b.top = Math.min(b.top, y); b.bottom = Math.max(b.bottom, y); }
    ctx.save();
    ctx.translate(((b.left + b.right) / 2 - box.left) * k, ((b.top + b.bottom) / 2 - box.top) * k);
    ctx.scale(((b.right - b.left) / 2) * k, ((b.bottom - b.top) / 2) * k);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, css(rgb(part.c), 0.85)); g.addColorStop(0.55, css(rgb(part.c), 0.6)); g.addColorStop(1, css(rgb(part.c), 0));
    ctx.fillStyle = g;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  return ctx.canvas;
}

// ---------- The three styles ----------

function glossy(part, k, box, w, h) {
  const c = rgb(part.c);
  const ctx = flat(part, k, box, w, h);
  const mask = flat(part, k, box, w, h, '#000').canvas;
  const s = span(part, k, box);
  const small = Math.min(part.line ? part.line * k : Infinity, part.letters ? s.h * 0.35 : Infinity, s.w, s.h);
  ctx.globalCompositeOperation = 'source-atop';
  const g = part.metal ? ctx.createLinearGradient(s.x, s.y, s.x + s.w, s.y + s.h * 0.35) : ctx.createLinearGradient(s.x + s.w * 0.3, s.y, s.x + s.w * 0.6, s.y + s.h);
  if (part.metal) {
    [[0, 0.1, 0], [0.18, 0.75, 1], [0.34, 0, 0], [0.52, 0.55, 0], [0.66, 0.85, 1], [0.82, 0, 0], [1, 0.6, 0]].forEach(([at, a, light]) => g.addColorStop(at, css(light ? WHITE : deep(c), light ? a * 0.7 : a * 0.6)));
  } else {
    g.addColorStop(0, css(WHITE, 0.26)); g.addColorStop(0.45, css(WHITE, 0)); g.addColorStop(0.55, css(deep(c), 0)); g.addColorStop(1, css(deep(c), 0.75));
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';
  creep(ctx, mask, css(deep(deep(c)), 0.75), small * 0.3, -small * 0.09, -small * 0.12); // shade from below right
  creep(ctx, mask, css(mix(deep(deep(c)), [40, 10, 60], 0.35), 0.8), k * 0.014, 0, 0); // a crisp rim
  if (small > k * 0.045) {
    // A curved glint just inside the top left edge: the shape nudged in, minus the shape nudged a little further.
    const glint = makeCanvas(w, h);
    const [a, b] = [Math.min(small * 0.11, k * 0.035), Math.min(small * 0.13, k * 0.042)];
    glint.drawImage(mask, a * 0.7, a);
    glint.globalCompositeOperation = 'destination-out';
    glint.drawImage(mask, (a + b) * 0.75, a + b);
    glint.globalCompositeOperation = 'source-in';
    const fade = glint.createLinearGradient(s.x, s.y, s.x + s.w * 0.75, s.y + s.h * 0.9);
    const bright = 0.5 + 0.45 * (Math.max(...c) / 255) ** 1.5; // dark things shine less
    fade.addColorStop(0, css(WHITE, bright)); fade.addColorStop(0.45, css(WHITE, bright * 0.6)); fade.addColorStop(0.75, 'rgba(255,255,255,0)');
    glint.fillStyle = fade;
    glint.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-atop';
    ctx.shadowColor = 'rgba(255,255,255,0.5)';
    ctx.shadowBlur = k * 0.008;
    ctx.drawImage(glint.canvas, 0, 0);
  }
  return ctx.canvas;
}

function puffy(part, k, box, w, h) {
  // Light is worked out at a third of the size: it's smooth, and the crisp colours and edges come from the full-size drawing.
  const lk = Math.min(k, Math.max(90, k / 3));
  const scale = lk / k;
  const [lw, lh] = [Math.ceil(w * scale), Math.ceil(h * scale)];
  const c = rgb(part.c);
  const ctx = flat(part, k, box, w, h);
  const mask = flat(part, k, box, w, h, '#000').canvas;
  const low = makeCanvas(lw, lh, true);
  low.drawImage(mask, 0, 0, w * scale, h * scale);
  const alpha = alphaOf(low.getImageData(0, 0, lw, lh).data);
  const depth = distanceField(alpha, lw, lh, { inside: true });
  let most = 1;
  for (let i = 0; i < depth.length; i++) if (alpha[i] && depth[i] < 1e8 && depth[i] > most) most = depth[i];
  const R = Math.min(most, lk * 0.17);
  let tall = new Float32Array(lw * lh);
  for (let i = 0; i < tall.length; i++) {
    if (!alpha[i]) continue;
    const u = 1 - Math.min(1, Math.max(0, depth[i]) / R);
    tall[i] = Math.sqrt(1 - u * u) * R;
  }
  tall = boxBlur(tall, lw, lh, Math.max(0.8, R * 0.16), 2);
  const shade = makeCanvas(lw, lh);
  const shine = makeCanvas(lw, lh);
  const [a, b] = [shade.createImageData(lw, lh), shine.createImageData(lw, lh)];
  const dark = deep(deep(c)).map((v, i) => Math.min(1, (v + 18) / (c[i] + 18)));
  for (let y = 0; y < lh; y++) {
    for (let x = 0; x < lw; x++) {
      const i = y * lw + x;
      const dx = tall[y * lw + Math.min(lw - 1, x + 1)] - tall[y * lw + Math.max(0, x - 1)];
      const dy = tall[Math.min(lh - 1, y + 1) * lw + x] - tall[Math.max(0, y - 1) * lw + x];
      const long = Math.sqrt(dx * dx + dy * dy + 4);
      const [nx, ny, nz] = [-dx / long, -dy / long, 2 / long];
      const lit = Math.min(1, Math.max(0, 0.42 + 0.62 * (-0.42 * nx - 0.62 * ny + 0.66 * nz)));
      const p = i * 4;
      for (let j = 0; j < 3; j++) a.data[p + j] = 255 * (dark[j] + (1 - dark[j]) * lit ** 1.25);
      a.data[p + 3] = 255;
      const half = -0.23 * nx - 0.34 * ny + 0.91 * nz;
      const spark = Math.max(0, half) ** (part.metal ? 26 : 60);
      const sky = Math.max(0, half) ** 9 * 0.2;
      const bounce = Math.max(0, 0.5 * nx + 0.8 * ny) ** 2 * (1 - nz) * 0.5; // light coming back up from below
      b.data[p] = 255 * Math.min(1, spark * 0.9 + sky + bounce * 0.95);
      b.data[p + 1] = 255 * Math.min(1, spark * 0.9 + sky + bounce * 0.75);
      b.data[p + 2] = 255 * Math.min(1, spark * 0.9 + sky + bounce * 0.9);
      b.data[p + 3] = 255;
    }
  }
  shade.putImageData(a, 0, 0);
  shine.putImageData(b, 0, 0);
  ctx.globalCompositeOperation = 'multiply';
  ctx.drawImage(shade.canvas, 0, 0, lw / scale, lh / scale);
  ctx.globalCompositeOperation = 'screen';
  ctx.drawImage(shine.canvas, 0, 0, lw / scale, lh / scale);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(mask, 0, 0);
  return ctx.canvas;
}

/** Smooth, repeatable wavering: a few sine waves whose phase depends on the seed. */
function unsteady(seed, much) {
  return (points, closed) => {
    let along = 0;
    const total = points.reduce((sum, p, i) => sum + (i ? Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) : 0), 0) || 1;
    const wave = (t, s) => (Math.sin(t * 9 + s) + Math.sin(t * 17 + s * 2.3) * 0.6 + Math.sin(t * 31 + s * 4.1) * 0.35) * much;
    return points.map((p, i) => {
      if (i) along += Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]);
      const calm = closed ? Math.min(1, along / 0.04, (total - along) / 0.04) : 1; // so the ends of a loop still meet
      return [p[0] + wave(along + p[1], seed) * calm, p[1] + wave(along + p[0], seed + 5) * calm];
    });
  };
}

function doodle(part, k, box, w, h, index) {
  const ctx = makeCanvas(w, h);
  const pen = Math.max(1.2, k * 0.013);
  const seed = index * 3.7 + 1;
  const c = rgb(part.c);
  const line = part.line;
  if (!line || line * k > pen * 2.5) for (const pass of [0, 1]) paint(ctx, part, k, box, INK, pen * (pass ? 0.75 : 1), unsteady(seed + pass * 11, 0.0045 + pass * 0.0035));
  // Colour goes on a little out of line, the way felt pens do.
  const inside = makeCanvas(w, h);
  paint(inside, part, k, box, css(mix(c, WHITE, 0.08)), 0, unsteady(seed, 0.0045));
  inside.globalCompositeOperation = 'source-atop';
  (part.marks ?? []).forEach((m, i) => paint(inside, m, k, box, m.c, 0, unsteady(seed + i * 2.1 + 20, 0.006)));
  const s = span(part, k, box);
  const small = Math.min(line ? line * k : Infinity, s.w, s.h);
  if (small > k * 0.07) {
    inside.strokeStyle = css(deep(c), 0.62);
    inside.lineWidth = k * 0.011;
    inside.lineCap = 'round';
    const gap = k * 0.034;
    for (let i = 0, x = s.x + s.w * 0.42; x < s.x + s.w + s.h; x += gap, i++) {
      inside.beginPath();
      inside.moveTo(x + Math.sin(i * 7) * gap * 0.3, s.y + s.h * 1.02);
      inside.lineTo(x + s.h * 0.42, s.y + s.h * (0.42 + Math.sin(i * 3.3) * 0.07));
      inside.stroke();
    }
    inside.strokeStyle = 'rgba(255,255,255,0.85)';
    inside.lineWidth = Math.min(k * 0.022, small * 0.14);
    inside.beginPath();
    const [x, y] = [s.x + s.w * 0.27, s.y + s.h * 0.24];
    inside.moveTo(x - small * 0.05, y + small * 0.13); inside.quadraticCurveTo(x - small * 0.03, y, x + small * 0.08, y - small * 0.05);
    inside.stroke();
  }
  ctx.drawImage(inside.canvas, 0, 0);
  return ctx.canvas;
}

const DRAW = { glossy, puffy, doodle };

/** Splits a part into the pieces that don't touch, so that each of two ears gets its own light. */
function pieces(part) {
  if (part.soft || part.plain) return [part];
  if (part.letters) {
    return part.letters.map(one => {
      const r = one.size * Math.max(0.5, [...one.text].length * 0.55);
      return { ...part, letters: [one], around: { left: one.x - r, right: one.x + r, top: one.y - one.size * 0.95, bottom: one.y + one.size * 0.35 } };
    });
  }
  const groups = [];
  for (const d of part.d.match(/M[^M]+/g)) {
    const e = edges([{ d, line: part.line }]);
    const touching = groups.filter(g => e.left < g.right && g.left < e.right && e.top < g.bottom && g.top < e.bottom);
    const all = [...touching, { ...e, list: [d] }];
    touching.forEach(g => groups.splice(groups.indexOf(g), 1));
    groups.push({
      left: Math.min(...all.map(g => g.left)), right: Math.max(...all.map(g => g.right)),
      top: Math.min(...all.map(g => g.top)), bottom: Math.max(...all.map(g => g.bottom)), list: all.flatMap(g => g.list),
    });
  }
  return groups.map(g => ({ ...part, d: g.list.join('') }));
}

/**
 * @param k  pixels per unit, where 1 unit is the width of a head
 * @returns { canvas, box } with the box in units
 */
export function craft(parts, style, k) {
  const air = 0.05;
  const roomy = e => ({ left: e.left - air, top: e.top - air, right: e.right + air, bottom: e.bottom + air });
  const box = roomy(edges(parts));
  const all = makeCanvas((box.right - box.left) * k, (box.bottom - box.top) * k);
  parts.flatMap(pieces).forEach((part, i) => {
    // Each piece is drawn on a sheet of its own size, a whole number of pixels from the corner.
    const e = roomy(edges([part]));
    const [x, y] = [Math.floor((e.left - box.left) * k), Math.floor((e.top - box.top) * k)];
    const own = { left: box.left + x / k, top: box.top + y / k };
    const [w, h] = [Math.ceil((e.right - own.left) * k), Math.ceil((e.bottom - own.top) * k)];
    if (part.soft) { all.drawImage(soft(part, k, own, w, h), x, y); return; }
    const piece = part.plain ? flat(part, k, own, w, h).canvas : DRAW[style](part, k, own, w, h, i);
    if (style !== 'doodle' && i) {
      // Each piece throws a little shade on the ones under it, and none on the sticker.
      all.save();
      all.globalCompositeOperation = 'source-atop';
      all.shadowColor = 'rgba(30,8,50,0.45)';
      all.shadowBlur = k * 0.035;
      all.shadowOffsetY = k * 0.014;
      all.drawImage(piece, x, y);
      all.restore();
    }
    all.drawImage(piece, x, y);
  });
  return { canvas: all.canvas, box };
}
