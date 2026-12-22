// Redraws a PSD from its layers. Used whenever the picture Photoshop saved in the
// file can't be used as is: a layer was hidden, or one file is split into many stickers.
//
// Plain layers are drawn with canvas. Anything canvas can't express (effects, clipping with
// blend modes, adjustment layers) is worked out pixel by pixel, only over the area it touches.
// The order things combine in follows what psd-tools established against Photoshop.
import { getLayerCanvas, getLayerMaskCanvas } from '../vendor/ag-psd.js';
import { makeCanvas, halve, alphaOf, boxBlur } from './raster.js';
import { toRgb, luma, blendFunction, scalesWithFill } from './colour.js';
import { adjustment, isApproximate } from './adjust.js';
import { gradientRamp, gradientPosition, RAMP } from './gradient.js';
import * as fxs from './effects.js';

const { active } = fxs;

const NATIVE_BLEND = {
  normal: 'source-over', 'pass through': 'source-over', dissolve: 'source-over',
  multiply: 'multiply', screen: 'screen', overlay: 'overlay',
  darken: 'darken', lighten: 'lighten',
  'hard light': 'hard-light', 'soft light': 'soft-light',
  difference: 'difference', exclusion: 'exclusion',
};
const isNormal = mode => NATIVE_BLEND[mode] === 'source-over';

const hasPixels = layer => (layer.right ?? 0) > (layer.left ?? 0) && (layer.bottom ?? 0) > (layer.top ?? 0);
const isFullRange = r => !r || (r[0] === 0 && r[1] === 0 && r[2] === 255 && r[3] === 255);
const blendIf = layer => {
  const source = layer.blendingRanges?.compositeGrayBlendSource;
  const below = layer.blendingRanges?.compositeGraphBlendDestinationRange;
  return isFullRange(source) && isFullRange(below) ? null : { source, below };
};
/** How much of a pixel Blend If keeps, for a brightness 0..255. */
const kept = (range, v) => {
  if (!range) return 1;
  const [a, b, c, d] = range;
  if (v < a || v > d) return 0;
  if (v < b) return (v - a + 1) / (b - a + 1);
  if (v > c) return (d - v + 1) / (d - c + 1);
  return 1;
};

/** What a layer uses that we can only approximate. Names are shown to the user. */
export function unsupportedFeatures(layer) {
  const out = [];
  if (layer.adjustment && (isApproximate(layer.adjustment) || !adjustment(layer.adjustment))) out.push('a colour adjustment');
  if (layer.blendMode === 'dissolve') out.push('Dissolve blending');
  if (layer.knockout) out.push('knockout');
  const fx = layer.effects;
  if (fx && !fx.disabled) {
    if (active(fx.bevel).length) out.push('bevels');
    if (active(fx.satin).length) out.push('satin');
    const gradients = [...active(fx.gradientOverlay), ...active(fx.stroke), ...active(fx.outerGlow), ...active(fx.innerGlow)];
    if (gradients.some(e => e.gradient?.type === 'noise')) out.push('noise gradients');
  }
  return out;
}

const EVERYWHERE = { x: -1e6, y: -1e6, w: 2e6, h: 2e6 };
const overlap = (a, b) => {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
};
const join = (a, b) => {
  if (!a || !b) return a ?? b;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};
const grow = (b, n) => ({ x: b.x - n, y: b.y - n, w: b.w + n * 2, h: b.h + n * 2 });

/** A canvas that knows where it sits in the (scaled) document. */
function surface({ x, y, w, h }) {
  const ctx = makeCanvas(w, h);
  return Object.assign(ctx, { x, y, w, h });
}
const read = (s, b = s) => s.getImageData(b.x - s.x, b.y - s.y, b.w, b.h);
const stamp = (dst, src, opacity = 1, op = 'source-over') => {
  dst.globalAlpha = opacity;
  dst.globalCompositeOperation = op;
  dst.drawImage(src.canvas, src.x - dst.x, src.y - dst.y);
  dst.globalAlpha = 1;
  dst.globalCompositeOperation = 'source-over';
};

export class Compositor {
  constructor(psd) {
    this.psd = psd;
    this.gray = psd.colorMode === 1;
    this.globalAngle = psd.imageResources?.globalAngle ?? 120;
    this.globalAltitude = psd.imageResources?.globalAltitude ?? 30;
    this.pixels = new Map(); // layer -> { level, canvas, x, y }
    this.masks = new Map();
    this.tiles = new Map(); // pattern id -> canvas
    this.adjustments = new Map();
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

  /** Photoshop crops the stored picture of a masked fill layer to its mask, which is no use once the mask is soft. */
  isCroppedFill(layer) {
    return !!layer.vectorFill && !layer.vectorMask && !!layer.mask?.userMaskFeather
      && !(layer.left <= 0 && layer.top <= 0 && layer.right >= this.psd.width && layer.bottom >= this.psd.height);
  }

  layerPixels(layer) {
    if (!hasPixels(layer) || !layer.rawData || this.isCroppedFill(layer)) return null;
    const cached = this.pixels.get(layer);
    if (cached?.level === this.level) return cached;
    const canvas = getLayerCanvas(layer);
    if (!canvas) return null;
    const entry = this.shrink(canvas, layer.left, layer.top, this.level);
    this.pixels.set(layer, entry);
    return entry;
  }

  /** Mask as alpha. White-by-default masks are stored inverted, so outside the bitmap is always 0. */
  maskPixels(layer) {
    const cached = this.masks.get(layer);
    if (cached?.level === this.level) return cached;
    const { mask } = layer;
    const inverted = (mask.defaultColor ?? 0) > 127;
    const source = layer.rawData && getLayerMaskCanvas(layer);
    let entry = { level: this.level, inverted, canvas: null, x: 0, y: 0 };
    if (source) {
      const ctx = source.getContext('2d');
      const img = ctx.getImageData(0, 0, source.width, source.height);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) d[i + 3] = inverted ? 255 - d[i] : d[i];
      ctx.putImageData(img, 0, 0);
      entry = { ...entry, ...this.shrink(source, mask.left ?? 0, mask.top ?? 0, this.level) };
      // A mask drawn from a vector path carries the path's own feather and density.
      const feather = ((mask.fromVectorData ? mask.vectorMaskFeather : mask.userMaskFeather) ?? 0) / this.unit;
      if (feather > 0.3) {
        const soft = this.feathered({ x: entry.x, y: entry.y, w: entry.canvas.width, h: entry.canvas.height, canvas: entry.canvas }, feather);
        entry = { ...entry, canvas: soft.canvas, x: soft.x, y: soft.y };
      }
    }
    this.masks.set(layer, entry);
    return entry;
  }

  /** Photoshop feathers a mask with three averaging passes. At the canvas edge the mask carries on outwards. */
  feathered(source, feather) {
    const room = Math.ceil(feather * 3) + 1;
    const out = surface(grow(source, room));
    stamp(out, source);
    const img = read(out);
    const { w, h } = out;
    const alpha = alphaOf(img.data);
    const page = { x: 0 - out.x, y: 0 - out.y, r: Math.ceil(this.psd.width / this.unit) - out.x, b: Math.ceil(this.psd.height / this.unit) - out.y };
    if (page.x > 0 || page.y > 0 || page.r < w || page.b < h) {
      const copy = alpha.slice();
      for (let y = 0; y < h; y++) {
        const sy = Math.min(h - 1, Math.max(0, Math.min(page.b - 1, Math.max(page.y, y))));
        for (let x = 0; x < w; x++) alpha[y * w + x] = copy[sy * w + Math.min(w - 1, Math.max(0, Math.min(page.r - 1, Math.max(page.x, x))))];
      }
    }
    const soft = boxBlur(alpha, w, h, feather, 3);
    for (let i = 0; i < soft.length; i++) img.data[i * 4 + 3] = soft[i] * 255;
    out.putImageData(img, 0, 0);
    return out;
  }

  /**
   * @param nodes    layers in Photoshop order, topmost first
   * @param isShown  (layer) => boolean
   * @param view     { left, top, right, bottom } in document pixels
   * @param level    render at 1 / 2^level
   * @param changes  Map of layer -> { x, y, opacity, effects } that differ in this animation frame
   */
  render(nodes, isShown, view, level, changes = null) {
    this.level = level;
    this.unit = 1 << level;
    this.isShown = isShown;
    this.changes = changes;
    const { unit } = this;
    const dst = surface({
      x: Math.floor(view.left / unit), y: Math.floor(view.top / unit),
      w: Math.max(1, Math.ceil((view.right - view.left) / unit)),
      h: Math.max(1, Math.ceil((view.bottom - view.top) / unit)),
    });
    this.drawNodes(dst, nodes);
    return dst.canvas;
  }

  effectsOf(node) {
    const fx = this.changes?.get(node)?.effects ?? node.effects;
    return fx && !fx.disabled ? fx : null;
  }

  opacityOf(node) { return this.changes?.get(node)?.opacity ?? node.opacity ?? 1; }

  shiftOf(node) {
    const c = this.changes?.get(node);
    return c?.x || c?.y ? { x: Math.round((c.x ?? 0) / this.unit), y: Math.round((c.y ?? 0) / this.unit) } : null;
  }

  drawNodes(dst, nodes) {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const node = nodes[i];
      const clipped = [];
      while (i > 0 && nodes[i - 1].clipping) clipped.push(nodes[--i]);
      if (this.isShown(node)) this.drawNode(dst, node, clipped.filter(this.isShown));
    }
  }

  drawNode(dst, node, clipped = []) {
    // Moving a layer is the same as looking at it from the other direction.
    const shift = this.shiftOf(node);
    if (!shift) { this.drawStill(dst, node, clipped); return; }
    dst.x -= shift.x; dst.y -= shift.y;
    this.drawStill(dst, node, clipped);
    dst.x += shift.x; dst.y += shift.y;
  }

  drawStill(dst, node, clipped) {
    if (node.adjustment) { this.drawAdjustment(dst, node, clipped); return; }
    const mode = node.blendMode ?? 'normal';
    const opacity = this.opacityOf(node);
    const fill = node.fillOpacity ?? 1;
    const fx = this.effectsOf(node);
    const masked = this.isMasked(node);
    const limits = blendIf(node);
    const plain = !masked && !fx && fill === 1 && !clipped.length && !limits && !node.channelBlendingRestrictions?.length;

    if (node.children && mode === 'pass through' && !node.artboard) {
      if (plain && opacity === 1) { this.drawNodes(dst, node.children); return; }
      if (!limits && fill === 1 && !(clipped.length && !this.reactsToBackdrop(node)) && !(fx && this.hasInnerEffects(fx))) { this.drawPassThrough(dst, node, fx, opacity, clipped); return; }
    }
    if (!node.children && plain && NATIVE_BLEND[mode] && node.transparencyShapesLayer !== false) {
      const px = this.layerPixels(node);
      if (px) { stamp(dst, px, opacity, NATIVE_BLEND[mode]); return; }
    }

    const room = fx ? this.reach(fx) : 0;
    const content = this.contentBox(node);
    const box = content && overlap(grow(content, room), grow(dst, room));
    if (!box) return;
    const body = surface(box);
    if (node.children) this.drawNodes(body, node.children);
    else if (!this.paintLeaf(body, node)) return;
    if (node.artboard) this.clipToRect(body, node.artboard.rect);
    const hidesEffects = fx && masked && (node.layerMaskAsGlobalMask || node.vectorMaskAsGlobalMask);
    if (masked && !hidesEffects) this.applyMasks(body, node);

    const canClipNatively = node.blendClippendElements !== false
      && clipped.every(c => isNormal(c.blendMode ?? 'normal') && !c.adjustment && !blendIf(c) && c.blendMode !== 'pass through');
    if (!fx && !limits && canClipNatively && NATIVE_BLEND[mode] && !(fill < 1 && scalesWithFill(mode)) && !node.channelBlendingRestrictions?.length && node.transparencyShapesLayer !== false) {
      for (const layer of clipped) {
        const own = surface(body);
        this.drawNode(own, layer);
        stamp(body, own, 1, 'source-atop');
      }
      stamp(dst, body, opacity * fill, NATIVE_BLEND[mode]);
      return;
    }
    this.drawByPixel(dst, node, body, { clipped, mode, opacity, fill, fx, limits, hidesEffects });
  }

  /** Whether anything in a group depends on what's under the group. */
  reactsToBackdrop(group) {
    return group.children.some(c => this.isShown(c) && (c.adjustment || !isNormal(c.blendMode ?? 'normal') || (c.children && this.reactsToBackdrop(c))));
  }

  /** Children of a pass-through group blend with what's below the group, then the group fades as a whole. */
  drawPassThrough(dst, node, fx, strength, clipped) {
    let region = null;
    let box = null;
    if (fx || clipped.length) {
      const room = fx ? this.reach(fx) : 0;
      const content = this.contentBox(node);
      box = content && overlap(grow(content, room), grow(dst, room));
      if (box) {
        const body = surface(box);
        this.drawNodes(body, node.children);
        this.applyMasks(body, node);
        region = alphaOf(read(body).data);
        if (fx) this.drawBehind(dst, box, region, fx, strength, 1, null, null);
      }
    }
    const after = surface(dst);
    stamp(after, dst);
    this.drawNodes(after, node.children);
    const area = clipped.length && box && overlap(box, dst);
    if (area) {
      const img = read(after, area);
      for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
      const on = surface(area);
      on.putImageData(img, 0, 0);
      for (const layer of clipped) this.drawNode(on, layer);
      const painted = read(on);
      const under = read(after, area).data;
      for (let i = 3; i < under.length; i += 4) painted.data[i] = under[i];
      on.putImageData(painted, 0, 0);
      const inside = new Float32Array(area.w * area.h);
      for (let i = 0; i < inside.length; i++) inside[i] = region[(area.y - box.y + ((i / area.w) | 0)) * box.w + area.x - box.x + (i % area.w)];
      this.mixIn(after, on, inside, 1);
    }
    const cover = surface(dst);
    cover.fillRect(0, 0, cover.w, cover.h);
    this.applyMasks(cover, node);
    this.mixIn(dst, after, alphaOf(read(cover).data), strength);
  }

  /** Move `dst` towards `after` by coverage * strength. */
  mixIn(dst, after, coverage, strength) {
    const box = overlap(dst, after);
    if (!box) return;
    const out = read(dst, box);
    const B = out.data;
    const S = read(after, box).data;
    for (let i = 0, p = 0; p < B.length; i++, p += 4) {
      const k = coverage[(box.y - after.y + ((i / box.w) | 0)) * after.w + (box.x - after.x) + (i % box.w)] * strength;
      if (!k) continue;
      const ba = B[p + 3] * (1 - k);
      const sa = S[p + 3] * k;
      const a = ba + sa;
      if (!a) { B[p + 3] = 0; continue; }
      for (let c = p; c < p + 3; c++) B[c] = (B[c] * ba + S[c] * sa) / a;
      B[p + 3] = a;
    }
    dst.putImageData(out, box.x - dst.x, box.y - dst.y);
  }

  drawAdjustment(dst, node, clipped) {
    if (!this.adjustments.has(node)) this.adjustments.set(node, adjustment(node.adjustment, this.gray));
    const change = this.adjustments.get(node);
    if (!change) return;
    const box = { x: dst.x, y: dst.y, w: dst.w, h: dst.h };
    const out = read(dst, box);
    const B = out.data;
    const S = new Uint8ClampedArray(B);
    change(S);
    if (clipped.length) {
      const on = surface(box);
      for (let i = 3; i < S.length; i += 4) S[i] = 255;
      on.putImageData(new ImageData(S, box.w, box.h), 0, 0);
      for (const layer of clipped) this.drawNode(on, layer);
      S.set(read(on).data);
    }
    let mask = null;
    if (this.isMasked(node)) {
      const cover = surface(box);
      cover.fillRect(0, 0, box.w, box.h);
      this.applyMasks(cover, node);
      mask = read(cover).data;
    }
    const strength = this.opacityOf(node) * (node.fillOpacity ?? 1);
    const mode = node.blendMode ?? 'normal';
    const limits = blendIf(node);
    const mix = isNormal(mode) ? null : blendFunction(mode);
    const rgb = [0, 0, 0];
    for (let p = 0; p < B.length; p += 4) {
      let k = B[p + 3] ? strength * (mask ? mask[p + 3] / 255 : 1) : 0;
      if (k && limits) k *= kept(limits.source, luma(S[p], S[p + 1], S[p + 2])) * kept(limits.below, luma(B[p], B[p + 1], B[p + 2]));
      if (!k) continue;
      if (mix) {
        mix(rgb, B[p] / 255, B[p + 1] / 255, B[p + 2] / 255, S[p] / 255, S[p + 1] / 255, S[p + 2] / 255);
        for (let c = 0; c < 3; c++) B[p + c] += k * (rgb[c] * 255 - B[p + c]);
      } else for (let c = 0; c < 3; c++) B[p + c] += k * (S[p + c] - B[p + c]);
    }
    dst.putImageData(out, 0, 0);
  }

  drawByPixel(dst, node, body, { clipped, mode, opacity, fill, fx, limits, hidesEffects }) {
    const box = { x: body.x, y: body.y, w: body.w, h: body.h };
    const n = box.w * box.h;
    let pixels = read(body).data;
    const region = alphaOf(pixels);
    let veil = null;
    if (hidesEffects) {
      const cover = surface(box);
      cover.fillRect(0, 0, box.w, box.h);
      this.applyMasks(cover, node);
      veil = alphaOf(read(cover).data);
    }

    const apart = clipped.length && node.blendClippendElements === false && !node.children && !(fx && this.hasInnerEffects(fx));
    const clipsLast = clipped.length && !apart && fx && node.blendClippendElements === false && node.blendInteriorElements;
    // Clipped layers paint on the base as if it were solid; its real outline is applied after.
    const withClips = data => {
      const solid = new Uint8ClampedArray(data);
      for (let i = 3; i < solid.length; i += 4) solid[i] = 255;
      const on = surface(box);
      on.putImageData(new ImageData(solid, box.w, box.h), 0, 0);
      for (const layer of clipped) this.drawNode(on, layer);
      return read(on).data;
    };
    if (clipped.length && !apart && !clipsLast) pixels = withClips(pixels);
    const colour = new Float32Array(n * 3);
    for (let i = 0, p = 0, q = 0; i < n; i++, p += 4, q += 3) {
      colour[q] = pixels[p] / 255; colour[q + 1] = pixels[p + 1] / 255; colour[q + 2] = pixels[p + 2] / 255;
    }

    const inner = [];
    const outer = [];
    let beside = null;
    if (fx) {
      const area = this.shapeBox(node);
      this.paintInside(fx, node, box, region, area, inner, outer);
      for (const o of outer) if (o.stroke) beside = beside ? beside.map((v, i) => Math.min(1, v + o.coverage[i])) : o.coverage;
      this.drawBehind(dst, box, region, fx, opacity, fill, beside, veil);
    }
    // Colour effects cover a layer without transparency shaping right to its corners.
    const separate = inner.length > 0 && !clipsLast && !isNormal(mode) && !node.blendInteriorElements;
    const scaled = scalesWithFill(mode) && !node.children && !(apart && fill === 1);
    const paint = { colour, mode, limits, locked: node.channelBlendingRestrictions, scale: null };
    if (scaled && node.transparencyShapesLayer === false) paint.scale = region.map(a => a * fill);
    else if (scaled && fill < 1) paint.scale = fill;

    const strength = veil ? region.map((a, i) => a * veil[i]) : region;
    const alpha = new Float32Array(n);
    if (separate) {
      for (let i = 0; i < n; i++) {
        let a = fill;
        for (const e of inner) { const w = (e.coverage ? e.coverage[i] : 1) * e.opacity; a += w * (1 - a); }
        alpha[i] = a * strength[i] * opacity;
      }
    } else if (inner.length) {
      const flat = clipsLast ? inner.filter(e => e.overlay) : inner;
      this.mergeInside(colour, alpha, flat, fill);
      paint.scale = null;
      if (clipsLast) {
        const done = new Uint8ClampedArray(n * 4);
        for (let i = 0, p = 0, q = 0; i < n; i++, p += 4, q += 3) for (let c = 0; c < 3; c++) done[p + c] = colour[q + c] * 255;
        withClips(done).forEach((v, p) => { if (p % 4 < 3) colour[(p >> 2) * 3 + (p % 4)] = v / 255; });
        this.mergeInside(colour, alpha, inner.filter(e => !e.overlay), null);
      }
      for (let i = 0; i < n; i++) alpha[i] *= strength[i] * opacity;
    } else for (let i = 0; i < n; i++) alpha[i] = strength[i] * fill * opacity;

    for (const o of outer) {
      if (o.after) continue;
      const coverage = o.coverage.map((v, i) => (alpha[i] >= 0.9999 ? 0 : Math.min(1, v / (1 - alpha[i]))) * (veil ? veil[i] : 1) * o.opacity * opacity);
      this.paint(dst, box, coverage, { colour: o.colour, mode: o.mode });
    }
    if (apart) {
      const after = surface(overlap(dst, box) ?? { x: 0, y: 0, w: 1, h: 1 });
      stamp(after, dst);
      this.paint(after, box, new Float32Array(n).fill(fill), paint);
      for (const layer of clipped) this.drawNode(after, layer);
      const coverage = new Float32Array(after.w * after.h);
      for (let y = 0; y < after.h; y++) for (let x = 0; x < after.w; x++) coverage[y * after.w + x] = strength[(y + after.y - box.y) * box.w + x + after.x - box.x];
      this.mixIn(dst, after, coverage, opacity);
    } else if (separate) this.paint(dst, box, strength, { ...paint, inner, fill, opacity });
    else this.paint(dst, box, alpha, paint);
    for (const o of outer) if (o.after) this.paint(dst, box, o.coverage.map((v, i) => v * o.opacity * opacity * (veil ? veil[i] : 1)), { colour: o.colour, mode: o.mode });
  }

  /** Fold effects into the layer's own colour, for layers that blend normally or blend with their effects as one. */
  mergeInside(colour, alpha, inner, fill) {
    if (fill !== null) alpha.fill(fill);
    const rgb = [0, 0, 0];
    for (const e of inner) {
      const mix = isNormal(e.mode) ? null : blendFunction(e.mode);
      const flat = e.colour.length === 3;
      for (let i = 0, q = 0; i < alpha.length; i++, q += 3) {
        const w = (e.coverage ? e.coverage[i] : 1) * e.opacity;
        if (!w) continue;
        const at = flat ? 0 : q;
        const [r, g, b] = [e.colour[at], e.colour[at + 1], e.colour[at + 2]];
        const a = alpha[i];
        const next = w + (1 - w) * a;
        if (mix) mix(rgb, colour[q], colour[q + 1], colour[q + 2], r, g, b);
        else { rgb[0] = r; rgb[1] = g; rgb[2] = b; }
        colour[q] = ((1 - w) * a * colour[q] + w * ((1 - a) * r + a * rgb[0])) / next;
        colour[q + 1] = ((1 - w) * a * colour[q + 1] + w * ((1 - a) * g + a * rgb[1])) / next;
        colour[q + 2] = ((1 - w) * a * colour[q + 2] + w * ((1 - a) * b + a * rgb[2])) / next;
        alpha[i] = next;
      }
    }
  }

  /**
   * Composite colour with coverage `alpha` (both laid out over `box`) onto `dst`.
   * With `inner`, each effect blends with what's below in its own mode (alpha is then the layer's outline).
   */
  paint(dst, box, alpha, { colour, mode, scale = null, limits = null, locked = null, inner = null, fill = 1, opacity = 1 }) {
    const at = overlap(dst, box);
    if (!at) return;
    const out = read(dst, at);
    const B = out.data;
    const mix = isNormal(mode) ? null : blendFunction(mode);
    const effects = inner?.map(e => ({ ...e, flat: e.colour.length === 3, mix: blendFunction(e.mode) }));
    const flat = colour.length === 3;
    const s = [0, 0, 0];
    const m = [0, 0, 0];
    const t = [0, 0, 0];
    const own = [0, 0, 0];
    const over = [0, 0, 0];
    for (let y = 0, p = 0; y < at.h; y++) {
      let i = (y + at.y - box.y) * box.w + at.x - box.x;
      for (let x = 0; x < at.w; x++, i++, p += 4) {
        let sa = alpha[i];
        if (!(sa > 0)) continue;
        const q = flat ? 0 : i * 3;
        s[0] = colour[q]; s[1] = colour[q + 1]; s[2] = colour[q + 2];
        const ba = B[p + 3] / 255;
        const br = B[p] / 255;
        const bg = B[p + 1] / 255;
        const bb = B[p + 2] / 255;
        if (limits) {
          sa *= kept(limits.source, luma(s[0], s[1], s[2]) * 255);
          if (ba) sa *= 1 - ba + ba * kept(limits.below, luma(br, bg, bb) * 255);
          if (!sa) continue;
        }
        const k = scale === null ? 1 : typeof scale === 'number' ? scale : scale[i];
        if (mix && ba) mix(m, br, bg, bb, s[0], s[1], s[2], k);
        else { m[0] = s[0]; m[1] = s[1]; m[2] = s[2]; }
        if (effects) {
          const cover = sa * opacity;
          let a = cover * fill;
          const base = [br, bg, bb];
          for (let c = 0; c < 3; c++) { t[c] = a * (m[c] - base[c]); m[c] = base[c] + fill * (m[c] - base[c]); }
          for (const e of effects) {
            const w = (e.coverage ? e.coverage[i] : 1) * e.opacity;
            if (!w) continue;
            const r = e.flat ? 0 : i * 3;
            e.mix(own, s[0], s[1], s[2], e.colour[r], e.colour[r + 1], e.colour[r + 2]);
            e.mix(over, m[0], m[1], m[2], e.colour[r], e.colour[r + 1], e.colour[r + 2]);
            const next = (1 - w) * a + w * cover;
            for (let c = 0; c < 3; c++) {
              s[c] = ((1 - w) * a * s[c] + w * cover * own[c]) / next;
              t[c] = (1 - w) * t[c] + w * cover * (over[c] - base[c]);
              m[c] = (1 - w) * m[c] + w * over[c];
            }
            a = next;
          }
          sa = a;
          if (!(sa > 0)) continue;
          for (let c = 0; c < 3; c++) m[c] = Math.min(1, Math.max(0, base[c] + t[c] / sa));
        }
        if (locked?.length && ba) for (const c of locked) if (c < 3) { m[c] = B[p + c] / 255; s[c] = m[c]; }
        const a = sa + ba * (1 - sa);
        const u = sa * (1 - ba);
        const v = ba * (1 - sa);
        const z = sa * ba;
        B[p] = (255 * (u * s[0] + v * br + z * m[0])) / a;
        B[p + 1] = (255 * (u * s[1] + v * bg + z * m[1])) / a;
        B[p + 2] = (255 * (u * s[2] + v * bb + z * m[2])) / a;
        B[p + 3] = a * 255;
      }
    }
    dst.putImageData(out, at.x - dst.x, at.y - dst.y);
  }

  // Where things are ------------------------------------------------------

  /** Area a layer or group can paint, in rendered pixels, without its own effects. */
  contentBox(node) {
    if (node.children) {
      if (node.artboard) return this.scaleBox(node.artboard.rect);
      return node.children.filter(this.isShown).reduce((all, child) => {
        if (child.clipping || child.adjustment) return all;
        const box = this.contentBox(child);
        if (!box) return all;
        const fx = this.effectsOf(child);
        const shift = this.shiftOf(child) ?? { x: 0, y: 0 };
        const full = fx ? grow(box, this.reach(fx)) : box;
        return join(all, { ...full, x: full.x + shift.x, y: full.y + shift.y });
      }, null);
    }
    if (hasPixels(node) && node.rawData && !this.isCroppedFill(node)) return this.scaleBox(node);
    if (node.vectorFill) return node.vectorMask?.paths?.length && !node.vectorMask.invert && !(node.vectorMask.fillStartsWithAllPixels && node.vectorMask.paths[0].operation !== 'combine') ? this.scaleBox(this.pathBox(node.vectorMask)) : EVERYWHERE;
    return null;
  }

  scaleBox({ left, top, right, bottom }) {
    const x = Math.floor(left / this.unit);
    const y = Math.floor(top / this.unit);
    return { x, y, w: Math.max(1, Math.ceil(right / this.unit) - x), h: Math.max(1, Math.ceil(bottom / this.unit) - y) };
  }

  pathBox({ paths }) {
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const path of paths) {
      const k = path.knots.map(n => n.points);
      k.forEach((a, i) => {
        const b = k[(i + 1) % k.length];
        for (let j = 0; j <= 16; j++) {
          const t = j / 16;
          const f = (p0, p1, p2, p3) => (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t * t * p2 + t ** 3 * p3;
          const x = f(a[2], a[4], b[0], b[2]);
          const y = f(a[3], a[5], b[1], b[3]);
          left = Math.min(left, x); right = Math.max(right, x);
          top = Math.min(top, y); bottom = Math.max(bottom, y);
        }
      });
    }
    return left > right ? { left: 0, top: 0, right: this.psd.width, bottom: this.psd.height } : { left, top, right, bottom };
  }

  /** The box gradients and patterns are laid out over, in document pixels. */
  shapeBox(node) {
    if (node.children) {
      const box = this.contentBox(node);
      const { unit } = this;
      return box ? { left: box.x * unit, top: box.y * unit, right: (box.x + box.w) * unit, bottom: (box.y + box.h) * unit } : this.page();
    }
    if (node.vectorMask?.paths?.some(p => p.knots.length) && !node.vectorMask.disable) return this.pathBox(node.vectorMask);
    return hasPixels(node) ? node : this.page();
  }

  page() { return { left: 0, top: 0, right: this.psd.width, bottom: this.psd.height }; }

  px(units) { return (units?.value ?? 0) / this.unit; }

  reach(fx) {
    let far = 0;
    for (const s of active(fx.dropShadow)) far = Math.max(far, this.px(s.size) + this.px(s.distance));
    for (const g of active(fx.outerGlow)) far = Math.max(far, this.px(g.size));
    for (const s of active(fx.stroke)) if (s.position !== 'inside') far = Math.max(far, this.px(s.size));
    for (const b of active(fx.bevel)) far = Math.max(far, this.px(b.size) + this.px(b.soften));
    return Math.ceil(far) + 2;
  }

  // Painting one layer ----------------------------------------------------

  paintLeaf(body, layer) {
    const px = this.layerPixels(layer);
    if (px) { stamp(body, px); return true; }
    const fill = layer.vectorFill;
    if (!fill) return false;
    if (fill.type === 'color') {
      body.fillStyle = `rgb(${toRgb(fill.color).map(Math.round).join()})`;
      body.fillRect(0, 0, body.w, body.h);
    } else {
      const area = fill.align === false ? this.page() : this.shapeBox(layer);
      const painted = this.fillPlane(fill, body, area, layer);
      if (!painted) return false;
      const img = body.createImageData(body.w, body.h);
      for (let i = 0, p = 0, q = 0; p < img.data.length; i++, p += 4, q += 3) {
        for (let c = 0; c < 3; c++) img.data[p + c] = painted.colour[q + c] * 255;
        img.data[p + 3] = painted.coverage[i] * 255;
      }
      body.putImageData(img, 0, 0);
    }
    if (layer.vectorMask && !layer.vectorMask.disable) this.clipToPath(body, layer);
    return true;
  }

  /** A gradient or pattern as colour and coverage over `box`. `t` overrides where pixels fall on a gradient. */
  fillPlane(fill, box, area, layer, t = null) {
    const n = box.w * box.h;
    if (fill.type === 'pattern' || fill.pattern) return this.patternPlane(fill.pattern ? { ...fill, ...fill.pattern } : fill, box, layer);
    const gradient = fill.gradient ?? fill;
    const style = fill.gradient ? (fill.type ?? fill.gradient.style) : fill.style;
    const ramp = gradientRamp(gradient, { reverse: fill.reverse ?? gradient.reverse, method: fill.interpolationMethod ?? gradient.interpolationMethod });
    const colour = new Float32Array(n * 3);
    const coverage = new Float32Array(n);
    const place = t ? null : gradientPosition({ style, angle: fill.angle ?? gradient.angle ?? 90, scale: fill.scale ?? gradient.scale ?? 1, offset: fill.offset ?? gradient.offset }, area);
    const { unit } = this;
    for (let y = 0, i = 0; y < box.h; y++) {
      const dy = (y + box.y + 0.5) * unit;
      for (let x = 0; x < box.w; x++, i++) {
        const v = t ? t[i] : place((x + box.x + 0.5) * unit, dy);
        const k = Math.round((v < 0 ? 0 : v > 1 ? 1 : v) * RAMP) * 4;
        colour[i * 3] = ramp[k]; colour[i * 3 + 1] = ramp[k + 1]; colour[i * 3 + 2] = ramp[k + 2];
        coverage[i] = ramp[k + 3];
      }
    }
    return { colour, coverage };
  }

  patternPlane({ id, scale = 1, angle = 0, phase, align, linked }, box, layer) {
    const clean = v => v?.replace(/\0+$/, '');
    const pattern = this.psd.patterns?.find(p => clean(p.id) === clean(id));
    if (!pattern?.data) return null;
    const { w, h } = pattern.bounds;
    if (!w || !h) return null;
    if (!this.tiles.has(pattern)) {
      const ctx = makeCanvas(w, h);
      ctx.putImageData(new ImageData(new Uint8ClampedArray(pattern.data.buffer, pattern.data.byteOffset, w * h * 4), w, h), 0, 0);
      this.tiles.set(pattern, ctx.canvas);
    }
    let tile = this.tiles.get(pattern);
    let size = scale / this.unit;
    // Shrink the tile in exact halves first, repeated 2 x 2 so odd sizes still join up.
    while (size <= 0.5 && tile.width > 1 && tile.height > 1) {
      const next = makeCanvas(tile.width, tile.height);
      for (const x of [0, 1]) for (const y of [0, 1]) next.drawImage(tile, (x * tile.width) / 2, (y * tile.height) / 2, tile.width / 2, tile.height / 2);
      tile = next.canvas;
      if (tile.width > 4 * w || size < 1 / 64) break;
      size *= 2;
    }
    const tied = (align ?? linked) !== false;
    const origin = tied ? layer.referencePoint ?? { x: 0, y: 0 } : { x: 0, y: 0 };
    const ctx = surface(box);
    const paint = ctx.createPattern(tile, 'repeat');
    const shrunk = size / (scale / this.unit);
    paint.setTransform(new DOMMatrix()
      .translate((origin.x + (phase?.x ?? 0)) / this.unit - box.x, (origin.y + (phase?.y ?? 0)) / this.unit - box.y)
      .rotate(-angle)
      .scale(size / shrunk * (shrunk === 1 ? 1 : shrunk)));
    ctx.fillStyle = paint;
    ctx.imageSmoothingEnabled = size !== 1;
    ctx.fillRect(0, 0, box.w, box.h);
    const { data } = read(ctx);
    const n = box.w * box.h;
    const colour = new Float32Array(n * 3);
    const coverage = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 3; c++) colour[i * 3 + c] = data[i * 4 + c] / 255;
      coverage[i] = data[i * 4 + 3] / 255;
    }
    return { colour, coverage };
  }

  isMasked(node) { return (node.mask && !node.mask.disabled) || this.usesVectorMask(node); }

  usesVectorMask(layer) {
    const vm = layer.vectorMask;
    return !!vm && !vm.disable && !layer.vectorFill && !layer.realMask && !layer.mask?.fromVectorData && vm.paths?.length > 0;
  }

  applyMasks(ctx, layer) {
    if (layer.mask && !layer.mask.disabled) {
      const m = this.maskPixels(layer);
      const density = layer.mask.userMaskDensity ?? (this.usesVectorMask(layer) ? 1 : layer.mask.vectorMaskDensity) ?? 1;
      const x = m.x - ctx.x;
      const y = m.y - ctx.y;
      if (m.inverted) {
        if (m.canvas) stamp(ctx, m, density, 'destination-out');
      } else if (density === 1) {
        ctx.globalCompositeOperation = 'destination-in';
        if (m.canvas) ctx.drawImage(m.canvas, x, y);
        else ctx.clearRect(0, 0, ctx.w, ctx.h);
        ctx.globalCompositeOperation = 'source-over';
      } else {
        const cover = surface(ctx);
        cover.fillStyle = `rgba(0,0,0,${1 - density})`;
        cover.fillRect(0, 0, ctx.w, ctx.h);
        cover.globalCompositeOperation = 'lighter';
        cover.globalAlpha = density;
        if (m.canvas) cover.drawImage(m.canvas, x, y);
        stamp(ctx, cover, 1, 'destination-in');
      }
    }
    if (this.usesVectorMask(layer)) this.clipToPath(ctx, layer);
  }

  clipToPath(ctx, layer) {
    const { paths, invert, fillStartsWithAllPixels } = layer.vectorMask;
    const feather = (layer.mask?.vectorMaskFeather ?? 0) / this.unit;
    const density = layer.mask?.vectorMaskDensity ?? 1;
    let cover = surface(feather > 0.3 ? grow(ctx, Math.ceil(feather * 3) + 1) : ctx);
    const X = v => v / this.unit - cover.x;
    const Y = v => v / this.unit - cover.y;
    if (fillStartsWithAllPixels && paths[0]?.operation !== 'combine') cover.fillRect(0, 0, cover.w, cover.h);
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
    cover.globalCompositeOperation = 'source-over';
    if (feather > 0.3) cover = this.feathered(cover, feather);
    if (density < 1) {
      const thin = surface(ctx);
      thin.fillStyle = `rgba(0,0,0,${1 - density})`;
      thin.fillRect(0, 0, thin.w, thin.h);
      stamp(thin, cover, density, 'lighter');
      cover = thin;
    }
    stamp(ctx, cover, 1, invert ? 'destination-out' : 'destination-in');
  }

  clipToRect(ctx, { left, top, right, bottom }) {
    const { unit } = this;
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillRect(left / unit - ctx.x, top / unit - ctx.y, (right - left) / unit, (bottom - top) / unit);
    ctx.globalCompositeOperation = 'source-over';
  }

  // Effects ---------------------------------------------------------------

  hasInnerEffects(fx) {
    return ['solidFill', 'gradientOverlay', 'patternOverlay', 'satin', 'innerGlow', 'innerShadow', 'stroke', 'bevel'].some(k => active(fx[k]).length);
  }

  angleOf(effect) { return ((effect.useGlobalLight ? this.globalAngle : effect.angle ?? 120) * Math.PI) / 180; }

  colourOf(color) { return toRgb(color).map(v => v / 255); }

  /** Shadows and outer glows, under the layer. A see-through layer never shows its own shadow through itself. */
  drawBehind(dst, box, region, fx, opacity, fill, beside, veil) {
    const { w, h } = box;
    const under = (coverage, always) => coverage.map((v, i) => {
      if (veil) v *= veil[i];
      if (!always) return v;
      const cut = beside ? Math.min(1, region[i] + beside[i]) : region[i];
      const left = 1 - region[i] * fill * opacity;
      return left > 1e-6 ? v * Math.min(1, (1 - cut) / left) : 0;
    });
    for (const s of active(fx.dropShadow).reverse()) {
      const angle = this.angleOf(s);
      const distance = this.px(s.distance);
      let plane = fxs.shadow(region, w, h, { size: this.px(s.size), choke: (s.choke?.value ?? 0) / 100, dx: -Math.cos(angle) * distance, dy: Math.sin(angle) * distance });
      plane = under(fxs.applyContour(plane, s.contour), s.layerConceals !== false);
      const strength = (s.opacity ?? 1) * opacity;
      const mode = s.blendMode ?? 'multiply';
      const scale = scalesWithFill(mode) ? plane.map(v => v * strength) : null;
      this.paint(dst, box, plane.map(v => v * strength), { colour: this.colourOf(s.color), mode, scale });
    }
    for (const g of active(fx.outerGlow)) {
      let plane = fxs.outerGlow(region, w, h, { size: this.px(g.size), choke: (g.choke?.value ?? 0) / 100, range: this.rangeOf(g), precise: g.technique === 'precise' });
      plane = fxs.applyContour(plane, g.contour);
      this.paintGlow(g, box, plane, (colour, coverage) => {
        const strength = (g.opacity ?? 1) * opacity;
        const mode = g.blendMode ?? 'screen';
        const shown = under(coverage, true).map(v => v * strength);
        this.paint(dst, box, shown, { colour, mode, scale: scalesWithFill(mode) ? shown : null });
      });
    }
  }

  /** What strokes follow: a shape layer's path, however see-through its fill, otherwise the layer itself. */
  traceOf(node, box, region) {
    if (!node.vectorFill || node.vectorFill.type === 'color' || !node.vectorMask?.paths?.some(p => p.knots.length) || node.vectorMask.disable) return region;
    const cover = surface(box);
    cover.fillRect(0, 0, box.w, box.h);
    if (!node.mask?.fromVectorData) this.applyMasks(cover, node);
    this.clipToPath(cover, node);
    return alphaOf(read(cover).data);
  }

  rangeOf(glow) { const r = glow.range ?? 0.5; return r > 1 ? r / 100 : r; }

  /** Glows are one colour, or a gradient running from the layer's edge outwards. */
  paintGlow(glow, box, plane, use) {
    if (!glow.gradient) { use(this.colourOf(glow.color), plane); return; }
    const { colour, coverage } = this.fillPlane({ gradient: glow.gradient, interpolationMethod: glow.interpolationMethod }, box, null, null, plane.map(v => 1 - v));
    use(colour, coverage.map((v, i) => (plane[i] > 0 ? v : 0)));
  }

  /** Everything painted on the layer itself, bottom to top, plus the parts of strokes and bevels beside it. */
  paintInside(fx, node, box, region, area, inner, outer) {
    const { w, h } = box;
    let traced = null;
    const fills = (e, aligned) => this.fillPlane(e, box, aligned ? area : this.page(), node);
    for (const e of active(fx.patternOverlay).reverse()) {
      const p = this.patternPlane({ ...e, ...e.pattern }, box, node);
      if (p) inner.push({ ...p, overlay: true, mode: e.blendMode ?? 'normal', opacity: e.opacity ?? 1 });
    }
    for (const e of active(fx.gradientOverlay).reverse()) {
      if (e.gradient) inner.push({ ...fills(e, e.align !== false), overlay: true, mode: e.blendMode ?? 'normal', opacity: e.opacity ?? 1 });
    }
    for (const e of active(fx.solidFill).reverse()) inner.push({ colour: this.colourOf(e.color), overlay: true, mode: e.blendMode ?? 'normal', opacity: e.opacity ?? 1 });
    for (const e of active(fx.satin)) {
      const coverage = fxs.satin(region, w, h, { size: this.px(e.size), distance: this.px(e.distance), angle: this.angleOf(e), invert: e.invert !== false, contour: e.contour });
      inner.push({ colour: this.colourOf(e.color), coverage, mode: e.blendMode ?? 'multiply', opacity: e.opacity ?? 1 });
    }
    for (const e of active(fx.innerGlow)) {
      let plane = fxs.innerGlow(region, w, h, { size: this.px(e.size), choke: (e.choke?.value ?? 0) / 100, range: this.rangeOf(e), precise: e.technique === 'precise', center: e.source === 'center' });
      plane = fxs.applyContour(plane, e.contour);
      this.paintGlow(e, box, plane, (colour, coverage) => inner.push({ colour, coverage, mode: e.blendMode ?? 'screen', opacity: e.opacity ?? 1 }));
    }
    for (const e of active(fx.innerShadow).reverse()) {
      const angle = this.angleOf(e);
      const distance = this.px(e.distance);
      const coverage = fxs.applyContour(fxs.innerShadow(region, w, h, { size: this.px(e.size), choke: (e.choke?.value ?? 0) / 100, dx: -Math.cos(angle) * distance, dy: Math.sin(angle) * distance }), e.contour);
      inner.push({ colour: this.colourOf(e.color), coverage, mode: e.blendMode ?? 'multiply', opacity: e.opacity ?? 1 });
    }
    for (const e of active(fx.stroke).reverse()) {
      const size = this.px(e.size);
      if (!size) continue;
      const { band, inside, distance, high } = fxs.strokeBand(traced ??= this.traceOf(node, box, region), w, h, size, e.position);
      let painted = { colour: this.colourOf(e.color), coverage: null };
      if (e.fillType === 'gradient' && e.gradient) {
        let t = null;
        if (e.gradient.style === 'shape burst') {
          t = distance.map(d => 1 - Math.min(1, Math.max(0, (high - d) / size)));
        }
        const edge = high * this.unit;
        const wide = { left: area.left - edge, top: area.top - edge, right: area.right + edge, bottom: area.bottom + edge };
        painted = this.fillPlane({ gradient: e.gradient, type: e.gradient.style }, box, e.gradient.align === false ? this.page() : wide, node, t);
      } else if (e.fillType === 'pattern' && e.pattern) painted = this.patternPlane(e.pattern, box, node) ?? painted;
      const mode = e.blendMode ?? 'normal';
      const opacity = e.opacity ?? 1;
      const through = plane => (painted.coverage ? plane.map((v, i) => v * painted.coverage[i]) : plane);
      // Over the layer it replaces what's there; next to the layer it fills the rest of the pixel.
      const on = inside.map((v, i) => Math.min(v, region[i]));
      const beside = band.map((v, i) => Math.max(0, Math.min(v - on[i], 1 - region[i])));
      if (e.position !== 'outside') inner.push({ colour: painted.colour, coverage: through(on.map((v, i) => (region[i] ? Math.min(1, v / region[i]) : 0))), mode, opacity });
      if (beside.some(v => v > 0)) outer.push({ colour: painted.colour, coverage: through(beside), mode, opacity, stroke: true });
    }
    for (const e of active(fx.bevel)) {
      const { light, shade } = fxs.bevel(region, w, h, {
        size: this.px(e.size), soften: this.px(e.soften), depth: e.strength > 10 ? e.strength / 100 : e.strength ?? 1,
        angle: this.angleOf(e), altitude: ((e.useGlobalLight ? this.globalAltitude : e.altitude ?? 30) * Math.PI) / 180,
        style: e.style ?? 'inner bevel', technique: e.technique, direction: e.direction, contour: e.contour, shapeContour: e.useShape ? e.shapeContour : null,
      });
      const parts = [
        [light, e.highlightColor, e.highlightBlendMode ?? 'screen', e.highlightOpacity ?? 0.75],
        [shade, e.shadowColor, e.shadowBlendMode ?? 'multiply', e.shadowOpacity ?? 0.75],
      ];
      for (const [coverage, color, mode, opacity] of parts) {
        const colour = this.colourOf(color);
        if (e.style !== 'outer bevel') inner.push({ colour, coverage, mode, opacity });
        if (e.style && e.style !== 'inner bevel') outer.push({ colour, coverage: coverage.map((v, i) => v * (1 - region[i])), mode, opacity, after: true });
      }
    }
  }
}
