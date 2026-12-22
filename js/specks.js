// Finds stray pixels: tiny marks sitting on their own, usually left by an accidental tap of the brush.
// They matter because each one gets its own ring of outline, and shrinks the artwork by stretching its crop.

const VISIBLE = 4; // alpha out of 255, the same cut-off the crop uses
const TINY = 0.01; // of the artwork's longest side
const APART = 0.008;

/** Horizontal runs of visible pixels, joined into connected pieces. */
function pieces(alphaAt, w, h) {
  const runs = [];
  const rows = new Int32Array(h + 1);
  const parent = [];
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  for (let y = 0; y < h; y++) {
    rows[y] = runs.length;
    let above = y ? rows[y - 1] : 0;
    const aboveEnd = rows[y];
    for (let x = 0; x < w; x++) {
      if (alphaAt(y * w + x) <= VISIBLE) continue;
      const from = x;
      while (x < w && alphaAt(y * w + x) > VISIBLE) x++;
      const id = runs.length;
      runs.push({ y, from, to: x });
      parent.push(id);
      if (!y) continue;
      while (above < aboveEnd && runs[above].to < from) above++;
      for (let i = above; i < aboveEnd && runs[i].from <= x; i++) parent[find(i)] = find(id);
    }
  }
  rows[h] = runs.length;
  const found = new Map();
  runs.forEach((run, i) => {
    const root = find(i);
    run.piece = found.get(root);
    if (!run.piece) found.set(root, run.piece = { left: run.from, right: run.to, top: run.y, bottom: run.y + 1 });
    const p = run.piece;
    p.left = Math.min(p.left, run.from);
    p.right = Math.max(p.right, run.to);
    p.bottom = run.y + 1;
  });
  return { runs, rows, pieces: [...found.values()] };
}

const side = p => Math.max(p.right - p.left, p.bottom - p.top);

/**
 * Boxes around stray specks.
 * @param alphaAt  pixel index => alpha 0..255
 * @param size     longest side of the artwork in these pixels, when it's already known
 */
export function findSpecks(alphaAt, w, h, size = null) {
  const all = pieces(alphaAt, w, h);
  if (all.pieces.length < 2) return [];
  const longest = size ?? side(all.pieces.reduce((a, b) => ({
    left: Math.min(a.left, b.left), right: Math.max(a.right, b.right), top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom),
  })));
  const biggest = Math.max(...all.pieces.map(side));
  // Shrinking smears a single pixel over its neighbours, hence the floor of 3.
  const limit = Math.min(Math.max(3, longest * TINY), biggest / 8);
  const reach = Math.max(2, Math.round(longest * APART));
  for (const p of all.pieces) p.tiny = side(p) <= limit;
  const alone = p => {
    for (let y = Math.max(0, p.top - reach); y < Math.min(h, p.bottom + reach); y++) {
      for (let i = all.rows[y]; i < all.rows[y + 1]; i++) {
        const run = all.runs[i];
        if (run.from >= p.right + reach) break;
        if (run.to > p.left - reach && !run.piece.tiny) return false;
      }
    }
    return true;
  };
  return all.pieces.filter(p => p.tiny && alone(p)).map(({ left, top, right, bottom }) => ({ left, top, right, bottom }));
}

export function eraseSpecks(ctx, specks) {
  for (const s of specks) ctx.clearRect(s.left - 1, s.top - 1, s.right - s.left + 2, s.bottom - s.top + 2);
}
