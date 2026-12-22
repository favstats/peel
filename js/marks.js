// Shows on the preview which part is which: every painted part has its own colour, and a line shows the way it goes.
import { shapeOf, PADDING } from './shape.js';
import { alongPath } from './puppet.js';

const COLOURS = ['#2f6bff', '#ff2f86', '#00a37a', '#8b45ff', '#e07a00', '#0097b8'];
export const colourOf = part => COLOURS[(part.no - 1) % COLOURS.length];

const drawn = new WeakMap(); // shape => { colour: { fill, line } }

/** A painted part as two pictures: its area, and the line round it. Both are finer than the map it was found on. */
function markOf(grid, part) {
  const shape = shapeOf(grid, part.strokes);
  if (!shape) return null;
  const colour = colourOf(part);
  if (!drawn.has(shape)) drawn.set(shape, {});
  const known = drawn.get(shape);
  if (known[colour]) return known[colour];
  const { gw, gh, cell } = grid;
  const fine = 3;
  const x0 = Math.max(1, Math.floor(shape.box.left / cell) + PADDING - 3);
  const y0 = Math.max(1, Math.floor(shape.box.top / cell) + PADDING - 3);
  const [cols, rows] = [Math.min(gw - 2, Math.ceil(shape.box.right / cell) + PADDING + 3) - x0, Math.min(gh - 2, Math.ceil(shape.box.bottom / cell) + PADDING + 3) - y0];
  let soft = Float32Array.from(shape.mask);
  for (let round = 0; round < 2; round++) soft = soft.map((v, i) => (i > gw && i < soft.length - gw - 1 ? (v * 2 + soft[i - 1] + soft[i + 1] + soft[i - gw] + soft[i + gw]) / 6 : 0));
  const [w, h] = [cols * fine, rows * fine];
  const [fill, line] = [new ImageData(w, h), new ImageData(w, h)];
  const [r, g, b] = [1, 3, 5].map(i => parseInt(colour.slice(i, i + 2), 16));
  for (let y = 0, o = 0; y < h; y++) {
    for (let x = 0; x < w; x++, o += 4) {
      const [fx, fy] = [Math.max(0, (x + 0.5) / fine - 0.5), Math.max(0, (y + 0.5) / fine - 0.5)];
      const [i, j] = [fx | 0, fy | 0];
      const [u, v, n] = [fx - i, fy - j, (j + y0) * gw + i + x0];
      const s = (soft[n] * (1 - u) + soft[n + 1] * u) * (1 - v) + (soft[n + gw] * (1 - u) + soft[n + gw + 1] * u) * v;
      fill.data.set([r, g, b, Math.min(1, Math.max(0, (s - 0.35) * 5)) * 255], o);
      const near = Math.min(1, Math.max(0, (0.46 - Math.abs(s - 0.5)) * 8));
      line.data.set(s > 0.42 ? [r, g, b, near * 255] : [255, 255, 255, near * 255], o);
    }
  }
  const sheet = data => { const canvas = new OffscreenCanvas(w, h); canvas.getContext('2d').putImageData(data, 0, 0); return canvas; };
  return (known[colour] = { fill: sheet(fill), line: sheet(line), x: (x0 - PADDING) * cell, y: (y0 - PADDING) * cell, w: cols * cell, h: rows * cell });
}

/** Draws one part's mark, in units of the artwork. */
export function drawMark(ctx, grid, part, { fill = 0, line = 0 }) {
  const mark = markOf(grid, part);
  if (!mark) return;
  ctx.save();
  if (fill) { ctx.globalAlpha = fill; ctx.drawImage(mark.fill, mark.x, mark.y, mark.w, mark.h); }
  if (line) { ctx.globalAlpha = line; ctx.drawImage(mark.line, mark.x, mark.y, mark.w, mark.h); }
  ctx.restore();
}

/** A line with a white rim, so it shows on anything, and an arrowhead at its end, or at both. */
export function drawWay(ctx, points, colour, { heads = 1, size = 1 }) {
  if (points.length < 2) return;
  const head = (tip, back) => {
    const a = Math.atan2(tip[1] - back[1], tip[0] - back[0]);
    for (const side of [2.55, -2.55]) { ctx.moveTo(tip[0] + 11 * size * Math.cos(a + side), tip[1] + 11 * size * Math.sin(a + side)); ctx.lineTo(...tip); }
  };
  const behind = (list, from) => { const tip = list[from]; const step = from ? -1 : 1; let i = from + step; while (list[i + step] && Math.hypot(list[i][0] - tip[0], list[i][1] - tip[1]) < 9 * size) i += step; return list[i]; };
  ctx.save();
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath();
  points.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
  if (heads) head(points.at(-1), behind(points, points.length - 1));
  if (heads > 1) head(points[0], behind(points, 0));
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 8 * size; ctx.stroke();
  ctx.strokeStyle = colour; ctx.lineWidth = 4 * size; ctx.stroke();
  ctx.restore();
}

/** The way a part goes, as points of the artwork. */
export function wayOf(grid, part) {
  const shape = shapeOf(grid, part.strokes);
  if (!shape || !['path', 'swing', 'spring'].includes(part.how)) return null;
  const u = Math.sqrt(grid.w * grid.h);
  const [x, y] = part.grab ? part.grab.map(n => n * u) : [shape.tip.x, shape.tip.y];
  if (part.how === 'path') return { points: Array.from({ length: 41 }, (_, i) => { const [dx, dy] = alongPath(part, i / 40); return [x + dx * u, y + dy * u]; }), heads: part.round ? 1 : 2 };
  return { points: [[x - part.dx * u, y - part.dy * u], [x + part.dx * u, y + part.dy * u]], heads: 2 };
}
