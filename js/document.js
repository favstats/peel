// One opened PSD: works out its stickers, picks sensible starting visibility, renders artwork.
import { readPsd, initializeCanvas, getCompositeCanvas } from '../vendor/ag-psd.js';
import { Compositor, unsupportedFeatures } from './compositor.js';
import { Artwork, thin } from './artwork.js';
import { toSrgb } from './icc.js';

initializeCanvas((w, h) => new OffscreenCanvas(w, h));

const hasArea = l => (l.right ?? 0) > (l.left ?? 0) && (l.bottom ?? 0) > (l.top ?? 0);

export class PsdDocument extends Artwork {
  constructor(buffer) {
    const psd = readPsd(buffer, {
      useRawData: true, skipThumbnail: true, skipLinkedFilesData: true,
      imageResourcesWhitelist: ['versionInfo', 'globalAngle', 'globalAltitude', 'iccProfile', 'animations'],
    });
    super(psd.width, psd.height);
    this.psd = psd;
    // ag-psd lists the bottom layer first (its README says otherwise). Flip to Photoshop's order.
    const flip = nodes => nodes?.reverse().forEach(layer => flip(layer.children));
    flip(this.psd.children);
    this.compositor = new Compositor(this.psd);
    this.toSrgb = toSrgb(this.psd.imageResources?.iccProfile);
    this.layers = [];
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

  /**
   * Artwork cropped to its visible pixels.
   * @param root     layer id to render alone, or null for the whole file
   * @param visible  Set of visible layer ids
   * @param tidy     { clean, cutout }
   */
  art(root, visible, tidy = {}) {
    return this.tidied(`${root}:${this.relevant(root, visible).join()}`, tidy, now => this.renderArt(root, visible, now));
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

  renderArt(root, visible, tidy) {
    if (root === null && !this.hasArtboards && this.matchesSaved(visible)) {
      const saved = this.savedArt(visible, tidy);
      if (saved) return saved;
    }
    const nodes = this.nodesFor(root);
    const isShown = layer => { const id = this.idOf.get(layer); return id === root || visible.has(id); };
    return this.focus((rect, level) => this.compositor.render(nodes, isShown, rect, level), tidy, { notes: this.notes(nodes, isShown) });
  }

  matchesSaved(visible) {
    return visible.size === this.saved.size && [...visible].every(id => this.saved.has(id));
  }

  /** The flattened picture Photoshop stored in the file: pixel-exact, when it's usable. */
  savedArt(visible, tidy) {
    if (this.psd.imageResources?.versionInfo?.hasRealMergedData === false && this.layers.length) return null;
    let full;
    try { full = getCompositeCanvas(this.psd); } catch { return null; }
    if (!full) return null;
    const level = this.levelFor(this.bounds);
    const found = this.crop(this.compositor.shrink(full, 0, 0, level).canvas, 1 << level, tidy);
    if (!found) return null;
    const art = this.cut(found, 1 << level, { notes: [] });
    if (art.opaque && this.layers.length) {
      // Some apps save a white-backed preview even though the layers are transparent.
      const isShown = l => visible.has(this.idOf.get(l));
      const layers = this.crop(this.compositor.render(this.topLevel, isShown, this.bounds, level), 1 << level);
      if (layers && !this.cut(layers, 1 << level, {}).opaque) return null;
    }
    return art;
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
  async animation(root, visible, kind, { clean = false, cutout = false } = {}) {
    const key = `${kind}:${clean}:${cutout}:${root}:${this.relevant(root, visible).join()}`;
    if (this.lastAnimation?.key !== key) this.lastAnimation = { key, result: await this.renderAnimation(root, visible, kind, { clean, cutout }) };
    return this.lastAnimation.result;
  }

  renderAnimation(root, visible, kind, tidy) {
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
    steps = thin(steps);
    const draw = (rect, level) => steps.map(({ isShown, changes }) => this.compositor.render(nodes, isShown, rect, level, changes));
    return this.focusAll(draw, tidy, {
      delays: steps[0].delay ? steps.map(s => s.delay) : null,
      notes: this.notes(nodes, l => steps.some(s => s.isShown(l))),
    });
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
