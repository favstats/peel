// One opened PSD: works out its stickers, picks sensible starting visibility, renders artwork.
import { readPsd, initializeCanvas, getCompositeCanvas } from '../vendor/ag-psd.js';
import { Compositor, unsupportedFeatures } from './compositor.js';
import { makeCanvas, alphaBounds } from './raster.js';
import { toSrgb } from './icc.js';
import { findSpecks, eraseSpecks } from './specks.js';

initializeCanvas((w, h) => new OffscreenCanvas(w, h));

const WORK_SIDE = 640; // artwork is rendered with its longest side between this and twice this
const FRAME_SIDE = 512; // the same for each frame of an animation
export const MAX_FRAMES = 89; // just under Telegram's 3 seconds at 30 frames per second

const hasArea = l => (l.right ?? 0) > (l.left ?? 0) && (l.bottom ?? 0) > (l.top ?? 0);

export class PsdDocument {
  constructor(buffer) {
    const magic = String.fromCharCode(...new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength)));
    if (magic !== '8BPS') throw new Error('This isn’t a Photoshop file. Peel opens .psd and .psb files.');
    this.psd = readPsd(buffer, {
      useRawData: true, skipThumbnail: true, skipLinkedFilesData: true,
      imageResourcesWhitelist: ['versionInfo', 'globalAngle', 'globalAltitude', 'iccProfile', 'animations'],
    });
    // ag-psd lists the bottom layer first (its README says otherwise). Flip to Photoshop's order.
    const flip = nodes => nodes?.reverse().forEach(layer => flip(layer.children));
    flip(this.psd.children);
    const { width, height } = this.psd;
    this.bounds = { left: 0, top: 0, right: width, bottom: height };
    this.compositor = new Compositor(this.psd);
    this.toSrgb = toSrgb(this.psd.imageResources?.iccProfile);
    this.layers = [];
    this.artCache = new Map();
    const number = (nodes, parent) => nodes.forEach(layer => {
      const id = this.layers.length;
      this.layers.push({ layer, parent });
      layer.children && number(layer.children, id);
    });
    number(this.psd.children ?? [], null);
    this.idOf = new Map(this.layers.map(({ layer }, id) => [layer, id]));
    this.saved = new Set(this.layers.flatMap(({ layer }, id) => (layer.hidden ? [] : [id])));
    this.hasArtboards = this.layers.some(({ layer }) => layer.artboard);
  }

  get topLevel() { return this.psd.children ?? []; }

  /** Everything the page needs to draw the layer list and start with good defaults. */
  describe() {
    const tree = nodes => nodes.map(layer => ({
      id: this.idOf.get(layer),
      name: layer.name || 'Layer',
      clipped: !!layer.clipping,
      group: !!layer.children,
      children: layer.children ? tree(layer.children) : undefined,
    }));
    const roots = this.splitRoots();
    const background = this.findBackgrounds(this.topLevel, this.bounds);
    const whole = new Set(this.saved);
    background.forEach(id => whole.delete(id));

    const stickers = roots.filter(id => !this.isEmpty(id));
    const shown = stickers.filter(id => this.saved.has(id));
    // One visible layer among many hidden ones means the layers are variations: offer them all.
    const start = shown.length > 1 ? shown : stickers;
    const split = new Set(this.saved);
    roots.forEach(id => split.delete(id));
    start.forEach(id => split.add(id));
    if (this.hasArtboards) {
      for (const id of roots) {
        const { layer } = this.layers[id];
        if (layer.artboard) this.findBackgrounds(layer.children, layer.artboard.rect).forEach(b => split.delete(b));
      }
    }
    return {
      width: this.psd.width,
      height: this.psd.height,
      tree: tree(this.topLevel),
      roots: stickers,
      mode: stickers.length > 1 && (this.hasArtboards || this.isSheet(shown)) ? 'split' : 'whole',
      visible: { whole: [...whole], split: [...split] },
      frames: this.photoshopFrames().length,
      flipbooks: Object.fromEntries([null, ...stickers].map(id => [id, this.pages(id, whole).length])),
      hiddenBackgrounds: background.map(id => this.layers[id].layer.name || 'Layer'),
    };
  }

  /** Layers that become stickers when splitting. Skips backgrounds and looks inside a single wrapping folder. */
  splitRoots() {
    let nodes = this.topLevel;
    for (;;) {
      const backgrounds = this.findBackgrounds(nodes, this.bounds);
      const usable = nodes.filter(l => !l.clipping && !l.adjustment && !backgrounds.includes(this.idOf.get(l)));
      if (usable.length !== 1 || !usable[0].children || usable[0].artboard) return usable.map(l => this.idOf.get(l));
      nodes = usable[0].children;
    }
  }

  /** True when the visible stickers are all groups laid out side by side, like a sticker sheet. */
  isSheet(ids) {
    if (ids.length < 2) return false;
    const boxes = ids.map(id => this.layers[id].layer).map(l => (l.children ? this.extent(l) : null));
    if (boxes.includes(null)) return false;
    return boxes.every((a, i) => boxes.slice(i + 1).every(b => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top));
  }

  extent(layer) {
    if (!layer.children) return hasArea(layer) ? layer : null;
    return layer.children.filter(l => !l.hidden).map(l => this.extent(l)).filter(Boolean).reduce((a, b) => (a ? {
      left: Math.min(a.left, b.left), top: Math.min(a.top, b.top),
      right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom),
    } : b), null);
  }

  isEmpty(id) {
    const { layer } = this.layers[id];
    if (layer.children) return !layer.children.some(c => !this.isEmpty(this.idOf.get(c)));
    return !hasArea(layer) && layer.vectorFill?.type !== 'color';
  }

  /** Bottom layers that fill the whole area edge to edge, as long as something else stays visible. */
  findBackgrounds(nodes, rect) {
    const found = [];
    const shown = nodes.filter(l => !l.hidden && !l.adjustment);
    for (let i = shown.length - 1; i > 0; i--) {
      const layer = shown[i];
      if (layer.clipping) { found.push(this.idOf.get(layer)); continue; }
      if (!shown.slice(0, i).some(l => !l.clipping && !this.isEmpty(this.idOf.get(l)))) break;
      if ((layer.opacity ?? 1) < 1 || !this.fillsArea(layer, rect)) break;
      found.push(this.idOf.get(layer));
    }
    // Clipped layers belong to the layer under them; drop any whose base was kept.
    while (found.length && this.layers[found[found.length - 1]].layer.clipping) found.pop();
    return found;
  }

  fillsArea(layer, rect) {
    if (!layer.children) {
      const solid = layer.vectorFill?.type === 'color';
      const covers = layer.left <= rect.left && layer.top <= rect.top && layer.right >= rect.right && layer.bottom >= rect.bottom;
      if (!covers && !solid) return false;
    }
    const level = this.levelFor(rect, 256);
    const canvas = this.compositor.render([layer], l => !l.hidden, rect, level);
    const { width, height } = canvas;
    const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
    // The last row and column can be fractional after shrinking, so leave them out.
    for (let y = 0; y < height - 1; y++) for (let x = 0; x < width - 1; x++) if (data[(y * width + x) * 4 + 3] < 250) return false;
    return true;
  }

  levelFor(rect, side = WORK_SIDE) {
    const longest = Math.max(rect.right - rect.left, rect.bottom - rect.top);
    return Math.max(0, Math.floor(Math.log2(longest / side)));
  }

  /**
   * Artwork cropped to its visible pixels.
   * @param root     layer id to render alone, or null for the whole file
   * @param visible  Set of visible layer ids
   * @param clean    leave out stray specks
   */
  art(root, visible, clean = false) {
    const plain = this.cached(`${root}:${this.relevant(root, visible).join()}`, () => this.renderArt(root, visible, false));
    if (!clean || !plain?.specks) return plain;
    const cleaned = this.cached(`clean:${root}:${this.relevant(root, visible).join()}`, () => this.renderArt(root, visible, true));
    return cleaned && { ...cleaned, specks: plain.specks };
  }

  cached(key, make) {
    if (this.artCache.has(key)) return this.artCache.get(key);
    const result = make();
    if (this.artCache.size > 60) this.artCache.delete(this.artCache.keys().next().value);
    this.artCache.set(key, result);
    return result;
  }

  relevant(root, visible) {
    if (root === null) return [...visible].sort((a, b) => a - b);
    const tops = new Set(this.nodesFor(root).map(l => this.idOf.get(l)));
    const inside = id => id !== null && (tops.has(id) || inside(this.layers[id].parent));
    return [...visible].filter(inside).sort((a, b) => a - b);
  }

  /** What to draw for one sticker: its layer, anything clipped to it, and the colour adjustments above it. */
  nodesFor(root) {
    if (root === null) return this.topLevel;
    const above = [];
    for (let id = root; id !== null; id = this.layers[id].parent) {
      const siblings = this.siblingsOf(id);
      above.unshift(...siblings.slice(0, siblings.indexOf(this.layers[id].layer)).filter(l => !l.clipping && this.onlyAdjusts(l)));
    }
    return [...above, ...this.withClipped(this.siblingsOf(root), root)];
  }

  onlyAdjusts(layer) {
    if (layer.adjustment) return true;
    return !!layer.children?.length && (layer.blendMode ?? 'pass through') === 'pass through' && layer.children.every(c => this.onlyAdjusts(c));
  }

  siblingsOf(id) {
    const { parent } = this.layers[id];
    return parent === null ? this.topLevel : this.layers[parent].layer.children;
  }

  withClipped(siblings, id) {
    const at = siblings.indexOf(this.layers[id].layer);
    let from = at;
    while (from > 0 && siblings[from - 1].clipping) from--;
    return siblings.slice(from, at + 1);
  }

  renderArt(root, visible, clean) {
    if (root === null && !this.hasArtboards && this.matchesSaved(visible)) {
      const saved = this.savedArt(visible, clean);
      if (saved) return saved;
    }
    const nodes = this.nodesFor(root);
    const isShown = layer => { const id = this.idOf.get(layer); return id === root || visible.has(id); };
    // Rough pass finds where the artwork is, second pass renders just that area at the right detail.
    const coarse = this.levelFor(this.bounds);
    const first = this.crop(this.compositor.render(nodes, isShown, this.bounds, coarse), clean);
    if (!first) return null;
    const rect = this.areaOf(first.area, 1 << coarse);
    const fine = this.levelFor(rect);
    const best = (fine < coarse && this.crop(this.compositor.render(nodes, isShown, rect, fine), clean, first.size * 2 ** (coarse - fine))) || first;
    return this.cut(best, 1 << (best === first ? coarse : fine), { redrawn: true, notes: this.notes(nodes, isShown) });
  }

  areaOf(area, unit) {
    return {
      left: Math.max(0, (area.left - 1) * unit), top: Math.max(0, (area.top - 1) * unit),
      right: Math.min(this.bounds.right, (area.right + 1) * unit), bottom: Math.min(this.bounds.bottom, (area.bottom + 1) * unit),
    };
  }

  matchesSaved(visible) {
    return visible.size === this.saved.size && [...visible].every(id => this.saved.has(id));
  }

  /** The flattened picture Photoshop stored in the file: pixel-exact, when it's usable. */
  savedArt(visible, clean) {
    if (this.psd.imageResources?.versionInfo?.hasRealMergedData === false && this.layers.length) return null;
    let full;
    try { full = getCompositeCanvas(this.psd); } catch { return null; }
    if (!full) return null;
    const level = this.levelFor(this.bounds);
    const found = this.crop(this.compositor.shrink(full, 0, 0, level).canvas, clean);
    if (!found) return null;
    const art = this.cut(found, 1 << level, { redrawn: false, notes: [] });
    if (art.opaque && this.layers.length) {
      // Some apps save a white-backed preview even though the layers are transparent.
      const isShown = l => visible.has(this.idOf.get(l));
      const layers = this.crop(this.compositor.render(this.topLevel, isShown, this.bounds, level), false);
      if (layers && !this.cut(layers, 1 << level, {}).opaque) return null;
    }
    return art;
  }

  /** Where the artwork is on a canvas, and which specks are on it. With clean, the specks are erased first. */
  crop(canvas, clean, size = null) {
    const { width, height } = canvas;
    const ctx = canvas.getContext('2d');
    const { data } = ctx.getImageData(0, 0, width, height);
    let area = alphaBounds(data, width, height);
    if (!area) return null;
    size ??= Math.max(area.right - area.left, area.bottom - area.top);
    const specks = findSpecks(i => data[i * 4 + 3], width, height, size);
    if (clean && specks.length) {
      const copy = makeCanvas(width, height, true);
      copy.drawImage(canvas, 0, 0);
      eraseSpecks(copy, specks);
      canvas = copy.canvas;
      area = alphaBounds(copy.getImageData(0, 0, width, height).data, width, height);
      if (!area) return null;
    }
    return { canvas, area, size, specks: specks.length };
  }

  cut({ canvas, area, specks }, unit, extra) {
    const w = area.right - area.left;
    const h = area.bottom - area.top;
    const ctx = makeCanvas(w, h);
    ctx.drawImage(canvas, -area.left, -area.top);
    const image = ctx.getImageData(0, 0, w, h);
    const { data } = image;
    let clear = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] < 200) clear++;
    if (this.toSrgb) { this.toSrgb(data); ctx.putImageData(image, 0, 0); }
    return { canvas: ctx.canvas, sourceSide: Math.max(w, h) * unit, opaque: clear < (w + h) * 2.1, specks, ...extra };
  }

  // ---------- Animation ----------

  /** Frames of Photoshop's own timeline, in playing order: [{ id, delay }]. */
  photoshopFrames() {
    const all = this.psd.imageResources?.animations;
    if (!all?.animations?.length) return [];
    const playing = all.animations.find(a => a.id === all.activeAnimation) ?? all.animations[0];
    const byId = new Map(all.frames.map(f => [f.id, f]));
    const frames = (playing.frames ?? []).map(id => byId.get(id)).filter(Boolean);
    return frames.length > 1 ? frames : [];
  }

  /** Layers that can be flicked through like a flipbook, first page first. */
  pages(root, visible) {
    const ids = root === null ? this.splitRoots()
      : (this.layers[root].layer.children ?? []).filter(l => !l.clipping && !l.adjustment).map(l => this.idOf.get(l));
    const usable = ids.filter(id => !this.isEmpty(id));
    const shown = usable.filter(id => visible.has(id));
    // Often only the top page is left visible in Photoshop, so one visible page means "all of them".
    return (shown.length > 1 ? shown : usable).reverse();
  }

  /** What each layer looks like in one timeline frame. States left out of the file carry over from the frame before. */
  layerStates(frames, visible) {
    const states = frames.map(() => ({ shown: new Set(), changes: new Map() }));
    this.layers.forEach(({ layer }, id) => {
      const forcedOff = this.saved.has(id) && !visible.has(id);
      const forcedOn = !this.saved.has(id) && visible.has(id);
      const now = { enable: !layer.hidden, offset: { x: 0, y: 0 }, opacity: undefined, effects: undefined };
      frames.forEach((frame, i) => {
        const set = layer.animationFrames?.find(s => s.frames.includes(frame.id));
        if (set) for (const key of Object.keys(now)) if (set[key] !== undefined) now[key] = set[key];
        if (!forcedOff && (now.enable || forcedOn)) states[i].shown.add(id);
        if (now.offset.x || now.offset.y || now.opacity !== undefined || now.effects) {
          states[i].changes.set(layer, { x: now.offset.x, y: now.offset.y, opacity: now.opacity, effects: now.effects });
        }
      });
    });
    return states;
  }

  /**
   * Frames cut to one shared area.
   * @param kind  'timeline' for Photoshop's frames, 'flipbook' for one layer per frame
   * @returns { frames: [canvas], delays: [seconds] | null, ... } or null when there's nothing to see
   */
  animation(root, visible, kind, clean = false) {
    const key = `${kind}:${clean}:${root}:${this.relevant(root, visible).join()}`;
    if (this.lastAnimation?.key !== key) this.lastAnimation = { key, result: this.renderAnimation(root, visible, kind, clean) };
    return this.lastAnimation.result;
  }

  renderAnimation(root, visible, kind, clean) {
    const nodes = this.nodesFor(root);
    let steps;
    if (kind === 'timeline') {
      const frames = this.photoshopFrames();
      steps = this.layerStates(frames, visible).map(({ shown, changes }, i) => ({
        delay: frames[i].delay || 0.1, changes, isShown: l => shown.has(this.idOf.get(l)),
      }));
    } else {
      const pages = this.pages(root, visible);
      const isPage = new Set(pages);
      steps = pages.map(page => ({
        changes: null,
        isShown: l => { const id = this.idOf.get(l); return id === page || id === root || (visible.has(id) && !isPage.has(id)); },
      }));
    }
    if (steps.length > MAX_FRAMES) { // more than the time limit can hold, so keep an even spread
      const every = steps.length / MAX_FRAMES;
      steps = Array.from({ length: MAX_FRAMES }, (_, i) => {
        const group = steps.slice(Math.floor(i * every), Math.floor((i + 1) * every));
        return { ...group[0], delay: group[0].delay && group.reduce((sum, s) => sum + s.delay, 0) };
      });
    }
    const coarse = this.levelFor(this.bounds, FRAME_SIDE / 2);
    const rough = this.together(steps, nodes, this.bounds, coarse, clean);
    if (!rough) return null;
    const rect = this.areaOf(rough.area, 1 << coarse);
    const fine = this.levelFor(rect, FRAME_SIDE);
    const best = this.together(steps, nodes, rect, fine, clean, rough.size * 2 ** (coarse - fine)) ?? rough;
    const unit = 1 << (best === rough ? coarse : fine);
    const cuts = best.canvases.map(canvas => this.cut({ canvas, area: best.area }, unit, {}));
    return {
      frames: cuts.map(c => c.canvas),
      delays: steps[0].delay ? steps.map(s => s.delay) : null,
      sourceSide: cuts[0].sourceSide,
      opaque: cuts.every(c => c.opaque),
      specks: best.specks,
      notes: this.notes(nodes, l => steps.some(s => s.isShown(l))),
    };
  }

  /** Draws every step over the same area, and measures them as if stacked. */
  together(steps, nodes, rect, level, clean, size = null) {
    const contexts = steps.map(({ isShown, changes }) => this.compositor.render(nodes, isShown, rect, level, changes).getContext('2d'));
    const { width, height } = contexts[0].canvas;
    const most = new Uint8ClampedArray(width * height);
    for (const ctx of contexts) {
      const { data } = ctx.getImageData(0, 0, width, height);
      for (let i = 0; i < most.length; i++) if (data[i * 4 + 3] > most[i]) most[i] = data[i * 4 + 3];
    }
    const measure = () => alphaBounds(most, width, height, 4, 1);
    let area = measure();
    if (!area) return null;
    size ??= Math.max(area.right - area.left, area.bottom - area.top);
    const specks = findSpecks(i => most[i], width, height, size);
    if (clean && specks.length) {
      contexts.forEach(ctx => eraseSpecks(ctx, specks));
      for (const s of specks) for (let y = s.top; y < s.bottom; y++) most.fill(0, y * width + s.left, y * width + s.right);
      area = measure();
      if (!area) return null;
    }
    return { canvases: contexts.map(c => c.canvas), area, size, specks: specks.length };
  }

  notes(nodes, isShown) {
    const found = new Set();
    const walk = list => list.forEach(layer => {
      if (!isShown(layer)) return;
      unsupportedFeatures(layer).forEach(f => found.add(f));
      layer.children && walk(layer.children);
    });
    walk(nodes);
    return [...found];
  }
}
