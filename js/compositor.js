// Redraws a PSD from its layers. Used whenever the picture Photoshop saved in the
// file can't be used as is: a layer was hidden, or one file is split into many stickers.
import { getLayerCanvas, getLayerMaskCanvas } from '../vendor/ag-psd.js';
import { makeCanvas, halve, distanceField, coverageCanvas } from './raster.js';

const NATIVE_BLEND = {
  normal: 'source-over', 'pass through': 'source-over', dissolve: 'source-over',
  multiply: 'multiply', screen: 'screen', overlay: 'overlay',
  darken: 'darken', lighten: 'lighten',
  'color dodge': 'color-dodge', 'color burn': 'color-burn',
  'hard light': 'hard-light', 'soft light': 'soft-light',
  difference: 'difference', exclusion: 'exclusion',
  hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity',
};

// Modes canvas has no equivalent for. b = below, s = this layer, both 0..1.
const burn = (b, s) => (b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s));
const dodge = (b, s) => (b <= 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s)));
const CUSTOM_BLEND = {
  'linear burn': (b, s) => b + s - 1,
  'linear dodge': (b, s) => b + s,
  'linear light': (b, s) => b + 2 * s - 1,
  'vivid light': (b, s) => (s <= 0.5 ? burn(b, 2 * s) : dodge(b, 2 * s - 1)),
  'pin light': (b, s) => (s <= 0.5 ? Math.min(b, 2 * s) : Math.max(b, 2 * s - 1)),
  'hard mix': (b, s) => (b + s >= 1 ? 1 : 0),
  subtract: (b, s) => b - s,
  divide: (b, s) => (s <= 0 ? (b <= 0 ? 0 : 1) : b / s),
};
const luma = (r, g, b) => 0.3 * r + 0.59 * g + 0.11 * b;

export function toRgb(color) {
  if (!color) return [0, 0, 0];
  if ('r' in color) return [color.r, color.g, color.b];
  if ('fr' in color) return [color.fr * 255, color.fg * 255, color.fb * 255];
  if ('h' in color) {
    const { h, s, b } = color;
    const f = n => {
      const k = (n + h * 6) % 6;
      return 255 * (b - b * s * Math.max(0, Math.min(k, 4 - k, 1)));
    };
    return [f(5), f(3), f(1)];
  }
  if ('c' in color) {
    const k = 1 - color.k / 255;
    return [color.c, color.m, color.y].map(v => 255 * (1 - v / 255) * k);
  }
  if ('k' in color) return [color.k, color.k, color.k];
  return [0, 0, 0];
}

const active = list => (Array.isArray(list) ? list : list ? [list] : []).filter(e => e.enabled !== false && e.present !== false);

/** What a layer uses that we can only approximate. Names are shown to the user. */
export function unsupportedFeatures(layer) {
  const out = [];
  if (layer.adjustment) out.push('adjustment layers');
  if (layer.blendMode === 'dissolve') out.push('Dissolve blending');
  if (layer.vectorFill && layer.vectorFill.type !== 'color' && !hasPixels(layer)) out.push('gradient or pattern fills');
  const limits = layer.blendingRanges;
  if ([limits?.compositeGrayBlendSource, limits?.compositeGraphBlendDestinationRange].some(r => r && r.join() !== '0,0,255,255')) out.push('Blend If');
  const fx = layer.effects;
  if (fx && !fx.disabled) {
    if (active(fx.gradientOverlay).length) out.push('gradient overlays');
    if (active(fx.patternOverlay).length) out.push('pattern overlays');
    if (active(fx.bevel).length) out.push('bevels');
    if (active(fx.satin).length) out.push('satin');
    if (active(fx.innerShadow).length) out.push('inner shadows');
    if (active(fx.innerGlow).length) out.push('inner glows');
    if (active(fx.stroke).some(s => s.fillType && s.fillType !== 'color')) out.push('gradient strokes');
  }
  if (layer.mask && !layer.mask.disabled && (layer.mask.userMaskFeather || layer.mask.vectorMaskFeather)) out.push('feathered masks');
  return out;
}

const hasPixels = layer => (layer.right ?? 0) > (layer.left ?? 0) && (layer.bottom ?? 0) > (layer.top ?? 0);

export class Compositor {
  constructor(psd) {
    this.psd = psd;
    this.globalAngle = psd.imageResources?.globalAngle ?? 120;
    this.pixels = new Map(); // layer id -> { level, canvas, x, y }
    this.masks = new Map();
  }

  /**
   * Shrink a decoded bitmap by 2^level, aligned to the document's own pixel grid
   * so that layers stay registered with each other.
   */
  shrink(canvas, left, top, level) {
    const unit = 1 << level;
    const x = Math.floor(left / unit);
    const y = Math.floor(top / unit);
    if (level === 0) return { level, canvas, x: left, y: top };
    const padX = left - x * unit;
    const padY = top - y * unit;
    const full = makeCanvas(
      Math.ceil((canvas.width + padX) / unit) * unit,
      Math.ceil((canvas.height + padY) / unit) * unit,
    );
    full.drawImage(canvas, padX, padY);
    return { level, canvas: halve(full.canvas, level), x, y };
  }

  layerPixels(layer, level) {
    if (!hasPixels(layer) || !layer.rawData) return null;
    const cached = this.pixels.get(layer);
    if (cached?.level === level) return cached;
    const canvas = getLayerCanvas(layer);
    if (!canvas) return null;
    const entry = this.shrink(canvas, layer.left, layer.top, level);
    this.pixels.set(layer, entry);
    return entry;
  }

  /** Mask as alpha. White-by-default masks are stored inverted, so outside the bitmap is always 0. */
  maskPixels(layer, level) {
    const cached = this.masks.get(layer);
    if (cached?.level === level) return cached;
    const { mask } = layer;
    const inverted = (mask.defaultColor ?? 0) > 127;
    const source = layer.rawData && getLayerMaskCanvas(layer);
    let entry = { level, inverted, canvas: null, x: 0, y: 0 };
    if (source) {
      const density = mask.userMaskDensity ?? 1;
      const ctx = source.getContext('2d');
      const img = ctx.getImageData(0, 0, source.width, source.height);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        const hidden = (255 - d[i]) * density;
        d[i + 3] = inverted ? hidden : 255 - hidden;
      }
      ctx.putImageData(img, 0, 0);
      entry = { ...entry, ...this.shrink(source, mask.left ?? 0, mask.top ?? 0, level) };
    }
    this.masks.set(layer, entry);
    return entry;
  }

  /**
   * @param nodes    layers in Photoshop order, topmost first
   * @param isShown  (layer) => boolean
   * @param view     { left, top, right, bottom } in document pixels
   * @param level    render at 1 / 2^level
   */
  render(nodes, isShown, view, level) {
    const unit = 1 << level;
    this.view = {
      x: view.left / unit, y: view.top / unit,
      w: Math.max(1, Math.ceil((view.right - view.left) / unit)),
      h: Math.max(1, Math.ceil((view.bottom - view.top) / unit)),
      level, unit,
    };
    this.isShown = isShown;
    const ctx = this.blank();
    this.drawNodes(ctx, nodes);
    return ctx.canvas;
  }

  blank() { return makeCanvas(this.view.w, this.view.h); }

  drawNodes(dst, nodes) {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const node = nodes[i];
      const clipped = [];
      while (i > 0 && nodes[i - 1].clipping) clipped.push(nodes[--i]);
      if (this.isShown(node)) this.drawNode(dst, node, clipped.filter(this.isShown));
    }
  }

  drawNode(dst, node, clipped, { mode = node.blendMode ?? 'normal', opacity = node.opacity ?? 1 } = {}) {
    const fill = node.fillOpacity ?? 1;
    const fx = node.effects && !node.effects.disabled ? node.effects : null;
    const masked = (node.mask && !node.mask.disabled) || this.usesVectorMask(node);
    const plain = !masked && !fx && fill === 1 && !clipped.length;

    if (node.children && plain && opacity === 1 && mode === 'pass through' && !node.artboard) {
      this.drawNodes(dst, node.children);
      return;
    }
    if (!node.children && plain && NATIVE_BLEND[mode]) {
      const px = this.layerPixels(node, this.view.level);
      if (px) {
        dst.globalAlpha = opacity;
        dst.globalCompositeOperation = NATIVE_BLEND[mode];
        dst.drawImage(px.canvas, px.x - this.view.x, px.y - this.view.y);
        dst.globalAlpha = 1;
        dst.globalCompositeOperation = 'source-over';
        return;
      }
    }

    const body = this.blank();
    if (node.children) this.drawNodes(body, node.children);
    else if (!this.paintLeaf(body, node)) return;
    if (node.artboard) this.clipToRect(body, node.artboard.rect);
    if (masked) this.applyMasks(body, node);

    // Effects follow the layer's shape, before fill opacity thins it out.
    const shape = fx ? this.copy(body.canvas) : null;
    if (fx) this.effectsBehind(dst, shape, fx, opacity);
    if (fill < 1) {
      body.globalCompositeOperation = 'destination-in';
      body.fillStyle = `rgba(0,0,0,${fill})`;
      body.fillRect(0, 0, this.view.w, this.view.h);
      body.globalCompositeOperation = 'source-over';
    }
    for (const layer of clipped) this.drawClipped(body, layer);
    if (fx) this.effectsInFront(body, shape, fx);
    this.blend(dst, body.canvas, mode, opacity);
  }

  copy(canvas) {
    const ctx = makeCanvas(canvas.width, canvas.height);
    ctx.drawImage(canvas, 0, 0);
    return ctx.canvas;
  }

  paintLeaf(ctx, layer) {
    const px = this.layerPixels(layer, this.view.level);
    if (px) {
      ctx.drawImage(px.canvas, px.x - this.view.x, px.y - this.view.y);
      return true;
    }
    if (layer.vectorFill?.type === 'color') {
      ctx.fillStyle = `rgb(${toRgb(layer.vectorFill.color).map(Math.round).join()})`;
      ctx.fillRect(0, 0, this.view.w, this.view.h);
      if (layer.vectorMask && !layer.vectorMask.disable) this.clipToPath(ctx, layer.vectorMask);
      return true;
    }
    return false;
  }

  usesVectorMask(layer) {
    const vm = layer.vectorMask;
    return !!vm && !vm.disable && !layer.vectorFill && !layer.realMask && !layer.mask?.fromVectorData && vm.paths?.length > 0;
  }

  applyMasks(ctx, layer) {
    if (layer.mask && !layer.mask.disabled) {
      const m = this.maskPixels(layer, this.view.level);
      if (m.canvas) {
        ctx.globalCompositeOperation = m.inverted ? 'destination-out' : 'destination-in';
        ctx.drawImage(m.canvas, m.x - this.view.x, m.y - this.view.y);
        ctx.globalCompositeOperation = 'source-over';
      } else if (!m.inverted) {
        ctx.clearRect(0, 0, this.view.w, this.view.h);
      }
    }
    if (this.usesVectorMask(layer)) this.clipToPath(ctx, layer.vectorMask);
  }

  clipToPath(ctx, { paths, invert, fillStartsWithAllPixels }) {
    const { x: vx, y: vy, unit, w, h } = this.view;
    const X = v => v / unit - vx;
    const Y = v => v / unit - vy;
    const cover = this.blank();
    if (fillStartsWithAllPixels) cover.fillRect(0, 0, w, h);
    const ops = { combine: 'source-over', subtract: 'destination-out', intersect: 'destination-in', exclude: 'xor' };
    // Sub-paths without their own operation belong to the shape before them.
    const shapes = [];
    for (const path of paths) {
      if (path.operation || !shapes.length) shapes.push({ op: path.operation ?? 'combine', rule: path.fillRule, path2d: new Path2D() });
      const { path2d } = shapes[shapes.length - 1];
      const k = path.knots.map(n => n.points);
      if (!k.length) continue;
      path2d.moveTo(X(k[0][2]), Y(k[0][3]));
      const count = path.open ? k.length - 1 : k.length;
      for (let i = 0; i < count; i++) {
        const a = k[i];
        const b = k[(i + 1) % k.length];
        path2d.bezierCurveTo(X(a[4]), Y(a[5]), X(b[0]), Y(b[1]), X(b[2]), Y(b[3]));
      }
      path2d.closePath();
    }
    for (const { op, rule, path2d } of shapes) {
      cover.globalCompositeOperation = ops[op] ?? 'source-over';
      cover.fill(path2d, rule === 'even-odd' ? 'evenodd' : 'nonzero');
    }
    ctx.globalCompositeOperation = invert ? 'destination-out' : 'destination-in';
    ctx.drawImage(cover.canvas, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
  }

  clipToRect(ctx, { left, top, right, bottom }) {
    const { x, y, unit } = this.view;
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillRect(left / unit - x, top / unit - y, (right - left) / unit, (bottom - top) / unit);
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Draw a clipped layer (or a coloured overlay) onto its base without growing the base. */
  drawClipped(base, layer) {
    const own = this.blank();
    this.drawNode(own, layer, [], { mode: 'normal', opacity: 1 });
    this.blendInside(base, own.canvas, layer.blendMode ?? 'normal', layer.opacity ?? 1);
  }

  blendInside(base, canvas, mode, opacity) {
    if (NATIVE_BLEND[mode] === 'source-over') {
      base.globalAlpha = opacity;
      base.globalCompositeOperation = 'source-atop';
      base.drawImage(canvas, 0, 0);
      base.globalAlpha = 1;
      base.globalCompositeOperation = 'source-over';
      return;
    }
    const { w, h } = this.view;
    const before = base.getImageData(0, 0, w, h).data;
    this.blend(base, canvas, mode, opacity);
    const after = base.getImageData(0, 0, w, h);
    for (let i = 3; i < before.length; i += 4) after.data[i] = before[i];
    base.putImageData(after, 0, 0);
  }

  blend(dst, canvas, mode, opacity) {
    if (NATIVE_BLEND[mode]) {
      dst.globalAlpha = opacity;
      dst.globalCompositeOperation = NATIVE_BLEND[mode];
      dst.drawImage(canvas, 0, 0);
      dst.globalAlpha = 1;
      dst.globalCompositeOperation = 'source-over';
      return;
    }
    const { w, h } = this.view;
    const out = dst.getImageData(0, 0, w, h);
    const B = out.data;
    const S = canvas.getContext('2d').getImageData(0, 0, w, h).data;
    const fn = CUSTOM_BLEND[mode];
    const whole = mode === 'darker color' ? 1 : mode === 'lighter color' ? -1 : 0;
    for (let i = 0; i < S.length; i += 4) {
      const sa = (S[i + 3] / 255) * opacity;
      if (sa === 0) continue;
      const ba = B[i + 3] / 255;
      const a = sa + ba * (1 - sa);
      const takeSource = whole && (luma(S[i], S[i + 1], S[i + 2]) - luma(B[i], B[i + 1], B[i + 2])) * whole < 0;
      for (let c = i; c < i + 3; c++) {
        const s = S[c] / 255;
        const b = B[c] / 255;
        const mixed = fn ? Math.min(1, Math.max(0, fn(b, s))) : whole ? (takeSource ? s : b) : s;
        B[c] = Math.round((255 * (sa * (1 - ba) * s + ba * (1 - sa) * b + sa * ba * mixed)) / a);
      }
      B[i + 3] = Math.round(a * 255);
    }
    dst.putImageData(out, 0, 0);
  }

  effectSize(units) { return (units?.value ?? 0) / this.view.unit; }

  /** Draw only the blurred, coloured silhouette of a shape. Spread (choke) grows it before blurring. */
  silhouette(shape, rgb, size, choke, dx, dy) {
    const ctx = this.blank();
    const spread = Math.min(1, (choke?.value ?? 0) / 100) * size;
    const blur = size - spread;
    if (spread > 0.5) {
      const { w, h } = this.view;
      const distance = distanceField(shape.getContext('2d').getImageData(0, 0, w, h).data, w, h);
      shape = coverageCanvas(w, h, [0, 0, 0], i => spread + 0.5 - distance[i]);
    }
    const away = this.view.w * 2 + 100;
    ctx.shadowColor = `rgb(${rgb.map(Math.round).join()})`;
    ctx.shadowBlur = blur;
    ctx.shadowOffsetX = away + dx;
    ctx.shadowOffsetY = dy;
    ctx.drawImage(shape, -away, 0);
    return ctx;
  }

  effectsBehind(dst, shape, fx, opacity) {
    for (const s of active(fx.dropShadow).reverse()) {
      const angle = ((s.useGlobalLight ? this.globalAngle : s.angle ?? 120) * Math.PI) / 180;
      const distance = this.effectSize(s.distance);
      const ctx = this.silhouette(shape, toRgb(s.color), this.effectSize(s.size), s.choke, -Math.cos(angle) * distance, Math.sin(angle) * distance);
      this.knockOut(ctx, shape);
      this.blend(dst, ctx.canvas, s.blendMode ?? 'multiply', (s.opacity ?? 1) * opacity);
    }
    for (const g of active(fx.outerGlow)) {
      const ctx = this.silhouette(shape, toRgb(g.color), this.effectSize(g.size), g.choke, 0, 0);
      this.knockOut(ctx, shape);
      this.blend(dst, ctx.canvas, g.blendMode ?? 'screen', (g.opacity ?? 1) * opacity);
    }
  }

  knockOut(ctx, shape) {
    ctx.shadowColor = 'transparent';
    ctx.globalCompositeOperation = 'destination-out';
    ctx.drawImage(shape, 0, 0);
  }

  effectsInFront(body, shape, fx) {
    const { w, h } = this.view;
    for (const s of active(fx.solidFill).reverse()) {
      const ctx = this.blank();
      ctx.drawImage(shape, 0, 0);
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = `rgb(${toRgb(s.color).map(Math.round).join()})`;
      ctx.fillRect(0, 0, w, h);
      this.blendInside(body, ctx.canvas, s.blendMode ?? 'normal', s.opacity ?? 1);
    }
    for (const s of active(fx.stroke).reverse()) {
      const size = this.effectSize(s.size);
      if (!size) continue;
      const data = shape.getContext('2d').getImageData(0, 0, w, h).data;
      const outer = s.position === 'inside' ? 0 : s.position === 'center' ? size / 2 : size;
      const inner = size - outer;
      const out = outer ? distanceField(data, w, h) : null;
      const into = inner ? distanceField(data, w, h, true) : null;
      const ring = coverageCanvas(w, h, toRgb(s.color), i => {
        const a = data[i * 4 + 3] / 255;
        const grown = out ? Math.min(1, Math.max(a, outer + 0.5 - out[i])) : a;
        const core = into ? Math.min(a, Math.max(0, into[i] - inner + 0.5)) : a;
        return Math.max(0, grown - core);
      });
      this.blend(body, ring, s.blendMode ?? 'normal', s.opacity ?? 1);
    }
  }
}
