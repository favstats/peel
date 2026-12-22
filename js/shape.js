// Finds out what someone painted on the artwork, and how that shape moves: an ear bends from where it's attached,
// and something in the middle of a face takes the skin around it along.

const PAD = 5; // empty cells round the artwork
const DETAIL = 256; // cells along its longest side

/**
 * A coarse map of where the artwork is.
 * @param look  (gw, gh, cell, pad) => what it looks like there: red, green, blue and opacity of every cell, 0 to 255
 */
export function makeGrid(w, h, look) {
  const cell = Math.max(w, h) / DETAIL;
  const [gw, gh] = [Math.ceil(w / cell) + PAD * 2, Math.ceil(h / cell) + PAD * 2];
  const colours = look(gw, gh, cell, PAD);
  return { w, h, cell, gw, gh, colours, solid: Uint8Array.from({ length: gw * gh }, (_, i) => (colours[i * 4 + 3] > 190 ? 1 : 0)), shapes: new Map() };
}

const spotX = (grid, i) => ((i % grid.gw) - PAD + 0.5) * grid.cell;
const spotY = (grid, i) => (Math.floor(i / grid.gw) - PAD + 0.5) * grid.cell;
export function cellAt({ gw, gh, cell }, x, y) {
  const i = Math.min(gw - 1, Math.max(0, Math.floor(x / cell) + PAD));
  const j = Math.min(gh - 1, Math.max(0, Math.floor(y / cell) + PAD));
  return j * gw + i;
}
/** A value between the cells. */
function between({ gw, gh, cell }, values, x, y) {
  const fx = Math.min(gw - 1.001, Math.max(0, x / cell + PAD - 0.5));
  const fy = Math.min(gh - 1.001, Math.max(0, y / cell + PAD - 0.5));
  const [i, j] = [fx | 0, fy | 0];
  const [u, v, n] = [fx - i, fy - j, j * gw + i];
  return (values[n] * (1 - u) + values[n + 1] * u) * (1 - v) + (values[n + gw] * (1 - u) + values[n + gw + 1] * u) * v;
}

/** For every cell: the nearest one that's in the mask, and how far that is, in cells. */
function nearest(mask, gw, gh) {
  const from = new Int32Array(mask.length).fill(-1);
  const far = new Float32Array(mask.length).fill(Infinity);
  for (let i = 0; i < mask.length; i++) if (mask[i]) { from[i] = i; far[i] = 0; }
  const look = (i, x, y, dx, dy) => {
    const [X, Y] = [x + dx, y + dy];
    if (X < 0 || Y < 0 || X >= gw || Y >= gh) return;
    const s = from[Y * gw + X];
    if (s < 0) return;
    const d = Math.hypot((s % gw) - x, Math.floor(s / gw) - y);
    if (d < far[i]) { far[i] = d; from[i] = s; }
  };
  for (let round = 0; round < 2; round++) {
    for (let y = 0, i = 0; y < gh; y++) for (let x = 0; x < gw; x++, i++) if (far[i]) { look(i, x, y, -1, 0); look(i, x, y, 0, -1); look(i, x, y, -1, -1); look(i, x, y, 1, -1); }
    for (let y = gh - 1, i = mask.length - 1; y >= 0; y--) for (let x = gw - 1; x >= 0; x--, i--) if (far[i]) { look(i, x, y, 1, 0); look(i, x, y, 0, 1); look(i, x, y, 1, 1); look(i, x, y, -1, 1); }
  }
  return { from, far };
}

/** Whether a stroke was drawn round something: it comes back to where it began, with more inside than the brush covers. Scribbling back and forth doesn't count. */
export function goesRound({ r, points: p }) {
  const n = p.length;
  if (n < 12) return false;
  let [area, long] = [0, 0];
  for (let i = 0; i < n; i += 2) {
    const [x, y, X, Y] = [p[i], p[i + 1], p[(i + 2) % n], p[(i + 3) % n]];
    area += (x * Y - X * y) / 2;
    if (i + 2 < n) long += Math.hypot(X - x, Y - y);
  }
  const roomy = Math.abs(area) > long * r * 0.7 && Math.abs(area) > (0.4 * long * long) / (4 * Math.PI);
  return Math.hypot(p[0] - p[n - 2], p[1] - p[n - 1]) < long * 0.22 && roomy;
}

/** Fills in the cells under a stroke. Its points and size are shares of `u`. */
function paint(grid, mask, stroke, u) {
  const { gw, gh, cell } = grid;
  const p = stroke.points.map(n => n * u);
  const loop = goesRound(stroke);
  const r = loop ? cell : Math.max(stroke.r * u, cell); // someone who draws a line round something means what's inside it
  for (let s = 0; s < Math.max(2, p.length - 2); s += 2) {
    const [ax, ay] = [p[s], p[s + 1]];
    const [bx, by] = p.length > 2 ? [p[s + 2], p[s + 3]] : [ax, ay];
    const [dx, dy] = [bx - ax, by - ay];
    const long = dx * dx + dy * dy || 1;
    const [x0, x1] = [Math.min(ax, bx) - r, Math.max(ax, bx) + r].map(x => Math.min(gw - 1, Math.max(0, Math.floor(x / cell) + PAD)));
    const [y0, y1] = [Math.min(ay, by) - r, Math.max(ay, by) + r].map(y => Math.min(gh - 1, Math.max(0, Math.floor(y / cell) + PAD)));
    for (let j = y0; j <= y1; j++) {
      for (let i = x0; i <= x1; i++) {
        const [x, y] = [(i - PAD + 0.5) * cell - ax, (j - PAD + 0.5) * cell - ay];
        const t = Math.min(1, Math.max(0, (x * dx + y * dy) / long));
        if ((x - t * dx) ** 2 + (y - t * dy) ** 2 <= r * r) mask[j * gw + i] = 1;
      }
    }
  }
  if (!loop) return;
  for (let j = 0; j < gh; j++) {
    const y = (j - PAD + 0.5) * cell;
    const cuts = [];
    for (let i = 0; i < p.length; i += 2) {
      const [ax, ay, bx, by] = [p[i], p[i + 1], p[(i + 2) % p.length], p[(i + 3) % p.length]];
      if (ay <= y !== by <= y) cuts.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
    }
    cuts.sort((a, b) => a - b);
    for (let c = 0; c + 1 < cuts.length; c += 2) for (let i = Math.max(0, Math.ceil(cuts[c] / cell + PAD - 0.5)); i < gw && (i - PAD + 0.5) * cell <= cuts[c + 1]; i++) mask[j * gw + i] = 1;
  }
}

/** Numbers the connected cells that `joins` says belong together. Returns the number of every cell, or -1, and how many cells each has. */
function pieces({ gw, solid }, use, joins) {
  const label = new Int32Array(solid.length).fill(-1);
  const sizes = [];
  const stack = [];
  for (let start = 0; start < label.length; start++) {
    if (!use(start) || label[start] >= 0) continue;
    const id = sizes.push(0) - 1;
    label[start] = id;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop();
      sizes[id]++;
      for (const n of [i - 1, i + 1, i - gw, i + gw]) if (label[n] < 0 && use(n) && joins(i, n, start)) { label[n] = id; stack.push(n); }
    }
  }
  return { label, sizes };
}

const differ = (colours, a, b) => Math.abs(colours[a * 4] - colours[b * 4]) + Math.abs(colours[a * 4 + 1] - colours[b * 4 + 1]) + Math.abs(colours[a * 4 + 2] - colours[b * 4 + 2]);
/** The areas of one colour in the picture. */
const areasOf = grid => (grid.areas ??= pieces(grid, i => grid.solid[i] === 1, (i, n, start) => differ(grid.colours, i, n) < 18 && differ(grid.colours, start, n) < 45));

/** The small things in the picture, like eyes: whatever isn't part of a large area. Each has a number, which also covers its immediate surroundings. */
function featuresOf(grid) {
  if (!grid.features) {
    const { label, sizes } = areasOf(grid);
    const all = grid.solid.reduce((n, s) => n + s, 0);
    const small = pieces(grid, i => grid.solid[i] === 1 && sizes[label[i]] < all * 0.03, () => true);
    // A line that runs all round a drawing isn't a thing, so it has to fill a fair part of the box it's in.
    const boxes = small.sizes.map(() => [Infinity, Infinity, -1, -1]);
    small.label.forEach((id, i) => {
      if (id < 0) return;
      const [b, x, y] = [boxes[id], i % grid.gw, Math.floor(i / grid.gw)];
      b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y);
    });
    const thing = small.sizes.map((size, id) => size > 5 && size < all * 0.08 && size > 0.3 * (boxes[id][2] - boxes[id][0] + 1) * (boxes[id][3] - boxes[id][1] + 1));
    const kept = small.label.map(id => (id >= 0 && thing[id] ? id : -1));
    const { from, far } = nearest(kept.map(id => (id >= 0 ? 1 : 0)), grid.gw, grid.gh);
    grid.features = { label: kept.map((id, i) => (id >= 0 ? id : far[i] <= 4.5 ? kept[from[i]] : -1)), core: kept, sizes: small.sizes, count: small.sizes.length };
  }
  return grid.features;
}

/** Someone who covers most of a leaf means the leaf, someone who just touches an eye doesn't mean the eye, and a gap in the middle of the paint is just a gap. */
function takeWhole(grid, mask) {
  const { gw, solid } = grid;
  const { label, sizes } = areasOf(grid);
  const covered = new Uint32Array(sizes.length);
  for (let i = 0; i < mask.length; i++) if (mask[i]) covered[label[i]]++;
  for (let i = 0; i < mask.length; i++) if (solid[i] && covered[label[i]] > sizes[label[i]] * 0.55) mask[i] = 1;
  const things = featuresOf(grid);
  const touched = new Uint32Array(things.count);
  let painted = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) { painted++; if (things.core[i] >= 0) touched[things.core[i]]++; }
  for (let i = 0; i < mask.length; i++) {
    const id = things.core[i] >= 0 ? things.core[i] : things.label[i];
    if (id < 0 || !solid[i]) continue;
    if (touched[id] > things.sizes[id] * 0.55) mask[i] = things.core[i] >= 0 ? 1 : mask[i];
    else if (touched[id] < things.sizes[id] * 0.35 && touched[id] < painted * 0.15) mask[i] = 0;
  }
  const gaps = pieces(grid, i => solid[i] === 1 && !mask[i], () => true);
  const open = new Uint8Array(gaps.sizes.length);
  for (let i = 0; i < mask.length; i++) if (gaps.label[i] >= 0 && [i - 1, i + 1, i - gw, i + gw].some(n => !solid[n])) open[gaps.label[i]] = 1;
  for (let i = 0; i < mask.length; i++) if (gaps.label[i] >= 0 && !open[gaps.label[i]] && gaps.sizes[gaps.label[i]] < painted) mask[i] = 1;
}

/**
 * How much every cell goes along with a shape that has artwork all round it, and the box that all of them are in.
 * Small things nearby go along in one piece, so an eye stays an eye.
 */
export function company(shape, grid, skirt) {
  const step = Math.max(1, Math.round(skirt / grid.cell));
  shape.company ??= new Map();
  if (!shape.company.has(step)) {
    const { label, count } = featuresOf(grid);
    let share = Float32Array.from(shape.far, far => ease(1 - far / (step * grid.cell)));
    const [sum, cells, mine] = [new Float32Array(count), new Uint32Array(count), new Uint32Array(count)];
    for (let i = 0; i < share.length; i++) if (label[i] >= 0) { sum[label[i]] += share[i]; cells[label[i]]++; mine[label[i]] += shape.mask[i]; }
    share = share.map((v, i) => {
      const id = label[i];
      if (id < 0 || shape.mask[i] || mine[id] > cells[id] * 0.1) return v;
      return (sum[id] / cells[id]) ** 1.5;
    });
    const { gw } = grid;
    for (let round = 0; round < 6; round++) share = share.map((v, i) => (i > gw && i < share.length - gw - 1 && !shape.mask[i] ? (v * 2 + share[i - 1] + share[i + 1] + share[i - gw] + share[i + gw]) / 6 : v));
    if (shape.company.size > 40) shape.company.clear();
    const box = { ...shape.box };
    share.forEach((v, i) => {
      if (v < 0.002) { share[i] = 0; return; }
      const [x, y] = [spotX(grid, i), spotY(grid, i)];
      box.left = Math.min(box.left, x - grid.cell); box.right = Math.max(box.right, x + grid.cell);
      box.top = Math.min(box.top, y - grid.cell); box.bottom = Math.max(box.bottom, y + grid.cell);
    });
    shape.company.set(step, { share, box });
  }
  return shape.company.get(step);
}

/** Nobody paints right up to the edge. Slivers that were left between the paint and the air belong to it too. */
function takeSlivers(grid, mask, thin) {
  const { gw, gh, solid } = grid;
  const rest = solid.map((s, i) => (s && !mask[i] ? 1 : 0));
  const inside = nearest(rest.map(r => 1 - r), gw, gh).far;
  const thick = nearest(rest.map((r, i) => (r && inside[i] > thin ? 1 : 0)), gw, gh).far;
  const queue = [];
  for (let i = 0; i < mask.length; i++) if (mask[i]) queue.push([i, 0]);
  for (let q = 0; q < queue.length; q++) {
    const [i, steps] = queue[q];
    if (steps > thin * 2.5) continue;
    for (const n of [i - 1, i + 1, i - gw, i + gw]) if (rest[n] && !mask[n] && thick[n] > thin + 0.5) { mask[n] = 1; queue.push([n, steps + 1]); }
  }
}

/**
 * Paint is never exact, so its edge moves to the nearest edge in the picture, if there's one close by.
 * What's surely painted and what surely isn't both spread out, slowly where the colour changes, and meet at the edge.
 * Where there's no edge they meet halfway, which is where the paint ended.
 */
function snap(grid, mask, slack) {
  const { gw, gh, solid, colours } = grid;
  const outside = solid.map((s, i) => (s && !mask[i] ? 1 : 0));
  const toOutside = nearest(outside, gw, gh).far;
  const toPaint = nearest(mask, gw, gh).far;
  const cost = new Float32Array(mask.length).fill(Infinity);
  const side = new Int8Array(mask.length);
  const heap = [];
  const push = (i, c) => {
    let k = heap.length;
    heap.push(null);
    while (k && heap[(k - 1) >> 1][1] > c) { heap[k] = heap[(k - 1) >> 1]; k = (k - 1) >> 1; }
    heap[k] = [i, c];
  };
  const pop = () => {
    const first = heap[0];
    const last = heap.pop();
    if (heap.length) {
      let k = 0;
      for (;;) {
        let c = 2 * k + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1][1] < heap[c][1]) c++;
        if (heap[c][1] >= last[1]) break;
        heap[k] = heap[c]; k = c;
      }
      heap[k] = last;
    }
    return first;
  };
  let sure = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!solid[i]) continue;
    if (mask[i] && toOutside[i] > slack) { side[i] = 1; sure++; } else if (!mask[i] && toPaint[i] > slack) side[i] = -1; else continue;
    cost[i] = 0;
  }
  if (sure < 4) return;
  for (let i = 0; i < mask.length; i++) if (side[i] && [i - 1, i + 1, i - gw, i + gw].some(n => solid[n] && !side[n])) push(i, 0);
  while (heap.length) {
    const [i, c] = pop();
    if (c > cost[i]) continue;
    for (const n of [i - 1, i + 1, i - gw, i + gw]) {
      if (!solid[n]) continue;
      const [a, b] = [i * 4, n * 4];
      const change = Math.abs(colours[a] - colours[b]) + Math.abs(colours[a + 1] - colours[b + 1]) + Math.abs(colours[a + 2] - colours[b + 2]);
      const next = c + 1 + Math.max(0, change - 12) * 0.35;
      if (next < cost[n]) { cost[n] = next; side[n] = side[i]; push(n, next); }
    }
  }
  for (let i = 0; i < mask.length; i++) if (solid[i] && side[i]) mask[i] = side[i] > 0 ? 1 : 0;
}

const ease = t => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * What was painted, as a shape that can move. Returns null if there's no artwork under the paint.
 * kind: 'attached' sticks out, like an ear, and bends from its joint. 'inside' has artwork all round it, like a nose. 'loose' touches nothing.
 */
export function shapeOf(grid, strokes) {
  const key = JSON.stringify(strokes);
  if (!grid.shapes.has(key)) grid.shapes.set(key, findShape(grid, strokes));
  return grid.shapes.get(key);
}

/** Whether the picture changes colour where the shape ends. */
function changes({ gw, solid, colours }, mask, i) {
  return [-1, 1, -gw, gw].some(step => {
    if (!solid[i + step] || mask[i + step]) return false;
    const inner = (mask[i - step * 2] ? i - step * 2 : i) * 4;
    const outer = (solid[i + step * 3] && !mask[i + step * 3] ? i + step * 3 : i + step) * 4;
    return Math.abs(colours[inner] - colours[outer]) + Math.abs(colours[inner + 1] - colours[outer + 1]) + Math.abs(colours[inner + 2] - colours[outer + 2]) > 70;
  });
}

function findShape(grid, strokes) {
  const { gw, gh, cell, solid, w, h } = grid;
  const u = Math.sqrt(w * h);
  const mask = new Uint8Array(gw * gh);
  for (const stroke of strokes) paint(grid, mask, stroke, u);
  for (let i = 0; i < mask.length; i++) mask[i] &= solid[i];
  const brush = (Math.max(...strokes.map(s => s.r)) * u) / cell;
  snap(grid, mask, Math.min(9, Math.max(2, brush * 0.55)));
  takeWhole(grid, mask);
  takeSlivers(grid, mask, Math.min(5, Math.max(1.5, brush * 0.35)));
  takeWhole(grid, mask);
  let [area, cx, cy, joints, jx, jy, open] = [0, 0, 0, 0, 0, 0, 0];
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  const joint = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const [x, y] = [spotX(grid, i), spotY(grid, i)];
    area++; cx += x; cy += y;
    box.left = Math.min(box.left, x - cell); box.right = Math.max(box.right, x + cell);
    box.top = Math.min(box.top, y - cell); box.bottom = Math.max(box.bottom, y + cell);
    const round = [i - 1, i + 1, i - gw, i + gw];
    if (round.some(n => solid[n] && !mask[n])) { joint[i] = 1; joints++; jx += x; jy += y; }
    else if (round.some(n => !solid[n])) open++;
  }
  if (area < 6) return null;
  const centre = { x: cx / area, y: cy / area };
  const shape = { mask, box, joint, area, centre, radius: Math.sqrt(area / Math.PI) * cell, size: { w, h } };
  if (!joints) {
    // Something that nearly touches the rest hangs on it by the place where it's closest.
    const { far } = nearest(solid.map((s, i) => (s && !mask[i] ? 1 : 0)), gw, gh);
    const gap = mask.reduce((least, m, i) => (m ? Math.min(least, far[i]) : least), Infinity);
    if (gap <= 7) for (let i = 0; i < mask.length; i++) if (mask[i] && far[i] <= gap + 1) { joint[i] = 1; joints++; jx += spotX(grid, i); jy += spotY(grid, i); }
  }
  if (!joints) return { ...shape, kind: 'loose', weight: new Float32Array(mask.length).fill(1), pivot: centre, tip: centre, reach: shape.radius, wide: true };
  if (open / (open + joints) < 0.42) return { ...shape, kind: 'inside', far: nearest(mask, gw, gh).far.map(d => d * cell), pivot: centre, tip: centre };

  // How far every cell is from the joint, going through the shape itself.
  const far = new Float32Array(mask.length).fill(Infinity);
  for (let i = 0; i < mask.length; i++) if (joint[i]) far[i] = 0;
  const steps = [[-1, 1], [-gw, 1], [-gw - 1, Math.SQRT2], [-gw + 1, Math.SQRT2]];
  for (let changed = true, round = 0; changed && round < 40; round++) {
    changed = false;
    for (const way of [1, -1]) {
      for (let n = 0; n < mask.length; n++) {
        const i = way > 0 ? n : mask.length - 1 - n;
        if (!mask[i]) continue;
        for (const [step, cost] of steps) {
          const d = far[i + step * way] + cost;
          if (d < far[i] - 1e-3) { far[i] = d; changed = true; }
        }
      }
    }
  }
  const all = [];
  for (let i = 0; i < mask.length; i++) if (mask[i] && far[i] < Infinity) all.push(far[i]);
  all.sort((a, b) => a - b);
  const reach = Math.max(2, all[Math.floor(all.length * 0.97)]);
  let [tx, ty, tips] = [0, 0, 0];
  for (let i = 0; i < mask.length; i++) if (mask[i] && far[i] >= reach * 0.85) { tx += spotX(grid, i); ty += spotY(grid, i); tips++; }
  const tip = tips ? { x: tx / tips, y: ty / tips } : centre;
  let pivot = { x: jx / joints, y: jy / joints };
  const spread = cells => cells.reduce((most, i) => Math.max(most, Math.hypot(spotX(grid, i) - pivot.x, spotY(grid, i) - pivot.y)), 0);
  const seam = [...joint.keys()].filter(i => joint[i]);
  let width = spread(seam);
  let share;
  if (width > reach * cell * 0.2 && seam.filter(i => changes(grid, mask, i)).length > seam.length * 0.7) {
    // It only touches what's next to it, like a leaf that lies on an apple. So it's held at one end, and the rest can lift off.
    const byTip = seam.sort((a, b) => Math.hypot(spotX(grid, b) - tip.x, spotY(grid, b) - tip.y) - Math.hypot(spotX(grid, a) - tip.x, spotY(grid, a) - tip.y));
    const root = byTip.slice(0, Math.max(1, Math.round(seam.length * 0.3)));
    pivot = { x: root.reduce((sum, i) => sum + spotX(grid, i), 0) / root.length, y: root.reduce((sum, i) => sum + spotY(grid, i), 0) / root.length };
    width = 0;
    const long = Math.hypot(tip.x - pivot.x, tip.y - pivot.y);
    share = i => ease((Math.hypot(spotX(grid, i) - pivot.x, spotY(grid, i) - pivot.y) / long - 0.04) / 0.3);
  } else {
    // An ear bends next to its joint and keeps its shape further up. A tail, which is long for its width, bends all along.
    const slim = (reach * reach) / area;
    const soft = Math.min(reach, Math.max(3, reach * Math.min(0.85, Math.max(0.26, 0.26 + (slim - 3) * 0.12)), (width / cell) * 0.75));
    share = i => ease(Math.min(far[i], soft) / soft);
  }
  // Everything outside does what the nearest bit of the shape does, so its soft edge comes along.
  const { from } = nearest(mask, gw, gh);
  let weight = Float32Array.from(from, share);
  for (let round = 0; round < 3; round++) weight = weight.map((v, i) => { const x = i % gw; return x && x < gw - 1 && i >= gw && i < weight.length - gw ? (v * 2 + weight[i - 1] + weight[i + 1] + weight[i - gw] + weight[i + gw]) / 6 : v; });
  // Where it lifts off, it mustn't take a rim of what's behind it along.
  for (let i = 0; i < mask.length; i++) if (joint[i] && weight[i] > 0.05) joint[i] = 0;
  const broad = Math.min(1, width / (reach * cell)); // how wide its joint is for its length
  return { ...shape, kind: 'attached', weight, pivot, reach: reach * cell, wide: width > reach * cell * 1.25, tip, most: 2.2 - 1.35 * ease((broad - 0.2) / 0.6) };
}

/**
 * What a shape does when the point (gx, gy) of it is dragged by (dx, dy): it turns round its joint and gets longer or shorter,
 * or, if it isn't on a joint, is simply shoved over.
 */
export function pulled(shape, grid, [gx, gy], dx, dy) {
  if (shape.kind === 'attached' && !shape.wide) {
    const [ax, ay] = [gx - shape.pivot.x, gy - shape.pivot.y];
    const [bx, by] = [ax + dx, ay + dy];
    const [long, now] = [Math.hypot(ax, ay), Math.hypot(bx, by)];
    if (long > shape.reach * 0.3) {
      const share = Math.min(1, Math.max(0.45, between(grid, shape.weight, gx, gy)));
      let turn = Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
      // Dragged past its joint there's no way to follow, so it eases back.
      if (Math.abs(turn) > 1.5) turn = (Math.sign(turn) * 1.5 * (Math.PI - Math.abs(turn))) / (Math.PI - 1.5);
      // The wider its joint, the sooner it gets stiff.
      const { most } = shape;
      const size = (now / long - 1) / share;
      return { turn: most * Math.tanh(turn / share / most), size: size > 0 ? 0.8 * Math.tanh(size / 0.8) : 0.3 * Math.tanh(size / 0.3), x: 0, y: 0 };
    }
  }
  return { turn: 0, size: 0, x: dx, y: dy };
}

/** An eyelid closes over most of its spot, not just the middle. */
const lid = far => 1 - ease((Math.sqrt(far) - 0.5) * 2);

/**
 * Where a point of the artwork goes: adds up what every moving shape does there.
 * @param doing  a list of { shape, x, y, turn, size, shut, eye, skirt }
 * @param layer  which shape the point belongs to, as an index into `doing`, or -1
 */
export function displace(doing, grid, layer, x, y, out) {
  let [ox, oy] = [0, 0];
  for (let i = 0; i < doing.length; i++) {
    const { shape, x: dx, y: dy, turn, size, shut, eye, skirt } = doing[i];
    if (eye) {
      const far = ((x - eye.x) ** 2 + (y - eye.y) ** 2) / (eye.r * eye.r);
      if (far < 1) oy -= shut * lid(far) * (y - eye.y);
      continue;
    }
    let share;
    if (shape.kind === 'inside') share = between(grid, company(shape, grid, skirt).share, x, y);
    else if (layer === i || (layer >= 0 && within(doing[layer].shape, shape))) share = between(grid, shape.weight, x, y);
    else continue;
    if (!share) continue;
    ox += dx * share;
    oy += dy * share;
    if (turn || size) {
      const [px, py] = [x - shape.pivot.x, y - shape.pivot.y];
      const [grow, cos, sin] = [1 + size * share, Math.cos(turn * share), Math.sin(turn * share)];
      ox += grow * (cos * px - sin * py) - px;
      oy += grow * (sin * px + cos * py) - py;
    }
  }
  out[0] = ox;
  out[1] = oy;
}

const inner = new WeakMap();
/** Whether one shape lies mostly on another, and so goes along with it. */
function within(small, large) {
  if (!inner.has(small)) inner.set(small, new Map());
  const known = inner.get(small);
  if (!known.has(large)) {
    let n = 0;
    for (let i = 0; i < small.mask.length; i++) n += small.mask[i] & large.mask[i];
    known.set(large, small.area <= large.area && n > small.area * 0.6);
  }
  return known.get(large);
}

/** Which shape every cell belongs to, as an index into `doing`, or -1. Shapes that stick out are cut out, so they can pass in front of the rest. */
export function owners(doing, grid) {
  const { gw, gh, solid } = grid;
  const owner = new Int8Array(solid.length).fill(-1);
  const order = doing.map(({ shape, eye }, i) => ({ shape, eye, i })).filter(d => !d.eye && d.shape.kind !== 'inside').sort((a, b) => b.shape.area - a.shape.area);
  if (!order.length) return { owner, cuts: [] };
  for (const { shape, i } of order) for (let n = 0; n < owner.length; n++) if (shape.mask[n]) owner[n] = i;
  const { from } = nearest(solid, gw, gh);
  const whole = owner.map((o, n) => (from[n] < 0 ? -1 : owner[from[n]]));
  // At the joint, a shape overlaps what it's attached to a little, so no seam shows.
  const cuts = order.map(({ shape, i }) => {
    const mine = whole.map(o => (o === i ? 1 : 0));
    for (let round = 0; round < 2; round++) {
      const was = mine.slice();
      for (let n = gw; n < mine.length - gw; n++) if (!was[n] && solid[n] && (was[n - 1] || was[n + 1] || was[n - gw] || was[n + gw])) {
        if ([n - 1, n + 1, n - gw, n + gw].some(k => was[k] && (shape.joint[k] || (round && !shape.mask[k])))) mine[n] = 1;
      }
    }
    return { i, mine };
  });
  // Cells are larger than pixels, so where a shape lifts off, every pixel goes to whichever side has its colour.
  const cut = whole.map(o => (o >= 0 ? 1 : 0));
  const [toShape, toRest] = [nearest(cut, gw, gh), nearest(cut.map((c, n) => (c || !solid[n] ? 0 : 1)), gw, gh)];
  const deepShape = nearest(cut.map((c, n) => (c && solid[n] && toRest.far[n] >= 3 ? 1 : 0)), gw, gh).from;
  const deepRest = nearest(cut.map((c, n) => (!c && solid[n] && toShape.far[n] >= 3 ? 1 : 0)), gw, gh).from;
  const attached = new Uint8Array(cut.length);
  for (const { shape } of order) for (let n = 0; n < attached.length; n++) attached[n] |= shape.joint[n];
  const toJoint = attached.some(a => a) ? nearest(attached, gw, gh).far : null;
  const edge = new Uint8Array(cut.length);
  for (let n = 0; n < edge.length; n++) edge[n] = Math.max(toShape.far[n], toRest.far[n]) <= 2.9 && deepShape[n] >= 0 && deepRest[n] >= 0 && !(toJoint?.[n] <= 3) ? 1 : 0;
  /** Whether a pixel in cell n is the shape's. Undefined if the cell says it all. */
  const { colours } = grid;
  const apart = (at, r, g, b) => (colours[at * 4] - r) ** 2 + (colours[at * 4 + 1] - g) ** 2 + (colours[at * 4 + 2] - b) ** 2;
  const shapes = (n, r, g, b) => (edge[n] ? apart(deepShape[n], r, g, b) <= apart(deepRest[n], r, g, b) : undefined);
  return { owner: whole, cuts, shapes };
}

export const PADDING = PAD;
