// One opened PSD: works out its stickers, picks sensible starting visibility, renders artwork.
import { readPsd, initializeCanvas, getCompositeCanvas } from '../vendor/ag-psd.js';
import { Compositor, unsupportedFeatures } from './compositor.js';
import { makeCanvas, alphaBounds } from './raster.js';

initializeCanvas((w, h) => new OffscreenCanvas(w, h));

const WORK_SIDE = 640; // artwork is rendered with its longest side between this and twice this

const hasArea = l => (l.right ?? 0) > (l.left ?? 0) && (l.bottom ?? 0) > (l.top ?? 0);

export class PsdDocument {
  constructor(buffer) {
    const magic = String.fromCharCode(...new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength)));
    if (magic !== '8BPS') throw new Error('This isn’t a Photoshop file. Peel opens .psd and .psb files.');
    this.psd = readPsd(buffer, {
      useRawData: true, skipThumbnail: true, skipLinkedFilesData: true,
      imageResourcesWhitelist: ['versionInfo', 'globalAngle'],
    });
    // ag-psd lists the bottom layer first (its README says otherwise). Flip to Photoshop's order.
    const flip = nodes => nodes?.reverse().forEach(layer => flip(layer.children));
    flip(this.psd.children);
    const { width, height } = this.psd;
    this.bounds = { left: 0, top: 0, right: width, bottom: height };
    this.compositor = new Compositor(this.psd);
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
   */
  art(root, visible) {
    const key = `${root}:${this.relevant(root, visible).join()}`;
    if (this.artCache.has(key)) return this.artCache.get(key);
    const result = this.renderArt(root, visible);
    if (this.artCache.size > 60) this.artCache.delete(this.artCache.keys().next().value);
    this.artCache.set(key, result);
    return result;
  }

  relevant(root, visible) {
    if (root === null) return [...visible].sort((a, b) => a - b);
    const inside = id => id !== null && (id === root || inside(this.layers[id].parent));
    const siblings = this.siblingsOf(root);
    const bases = this.withClipped(siblings, root).map(l => this.idOf.get(l));
    return [...visible].filter(id => bases.some(b => id === b) || inside(id)).sort((a, b) => a - b);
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

  renderArt(root, visible) {
    if (root === null && !this.hasArtboards && this.matchesSaved(visible)) {
      const saved = this.savedArt(visible);
      if (saved) return saved;
    }
    const nodes = root === null ? this.topLevel : this.withClipped(this.siblingsOf(root), root);
    const isShown = layer => { const id = this.idOf.get(layer); return id === root || visible.has(id); };
    // Rough pass finds where the artwork is, second pass renders just that area at the right detail.
    const coarse = this.levelFor(this.bounds);
    const first = this.compositor.render(nodes, isShown, this.bounds, coarse);
    let area = this.crop(first);
    if (!area) return null;
    let canvas = first;
    const unit = 1 << coarse;
    const rect = {
      left: Math.max(0, (area.left - 1) * unit), top: Math.max(0, (area.top - 1) * unit),
      right: Math.min(this.bounds.right, (area.right + 1) * unit), bottom: Math.min(this.bounds.bottom, (area.bottom + 1) * unit),
    };
    const fine = this.levelFor(rect);
    if (fine < coarse) {
      canvas = this.compositor.render(nodes, isShown, rect, fine);
      area = this.crop(canvas) ?? area;
    }
    return this.cut(canvas, area, 1 << fine, { redrawn: true, notes: this.notes(nodes, isShown) });
  }

  matchesSaved(visible) {
    return visible.size === this.saved.size && [...visible].every(id => this.saved.has(id));
  }

  /** The flattened picture Photoshop stored in the file: pixel-exact, when it's usable. */
  savedArt(visible) {
    if (this.psd.imageResources?.versionInfo?.hasRealMergedData === false && this.layers.length) return null;
    let full;
    try { full = getCompositeCanvas(this.psd); } catch { return null; }
    if (!full) return null;
    const level = this.levelFor(this.bounds);
    const canvas = this.compositor.shrink(full, 0, 0, level).canvas;
    const area = this.crop(canvas);
    if (!area) return null;
    const art = this.cut(canvas, area, 1 << level, { redrawn: false, notes: [] });
    if (art.opaque && this.layers.length) {
      // Some apps save a white-backed preview even though the layers are transparent.
      const isShown = l => visible.has(this.idOf.get(l));
      const layers = this.compositor.render(this.topLevel, isShown, this.bounds, level);
      const actual = this.crop(layers);
      if (actual && !this.cut(layers, actual, 1 << level, {}).opaque) return null;
    }
    return art;
  }

  crop(canvas) {
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    return alphaBounds(data, canvas.width, canvas.height);
  }

  cut(canvas, area, unit, extra) {
    const w = area.right - area.left;
    const h = area.bottom - area.top;
    const ctx = makeCanvas(w, h);
    ctx.drawImage(canvas, -area.left, -area.top);
    const { data } = ctx.getImageData(0, 0, w, h);
    let clear = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] < 200) clear++;
    return { canvas: ctx.canvas, sourceSide: Math.max(w, h) * unit, opaque: clear < (w + h) * 2.1, ...extra };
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
