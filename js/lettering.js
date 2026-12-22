// Sets a few words as chunky sticker lettering, as parts that craft.js can finish in any style.
import { makeCanvas } from './raster.js';

const FAMILY = 'Peel lettering';
const FONT = `"${FAMILY}", "Arial Rounded MT Bold", "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", system-ui, sans-serif`;
const WIDEST = 1.1; // units
const TALLEST = 0.42;

let loading;
/** Workers don't see the page's fonts, so the lettering font is loaded here. Without it, a system font steps in. */
export const fontReady = () => (loading ??= (async () => {
  const face = new FontFace(FAMILY, `url(${new URL('../fonts/bagel-fat-one-latin-400-normal.woff2', import.meta.url)})`);
  (self.fonts ?? document.fonts).add(await face.load());
})().catch(() => {}));

/** Breaks words over up to three lines, as evenly as possible. */
export function wrap(text, widthOf) {
  const words = text.trim().split(/\s+/);
  const longest = Math.max(...words.map(widthOf));
  let best = [words.join(' ')];
  for (let count = 1; count <= Math.min(3, words.length); count++) {
    const target = Math.max(longest, widthOf(words.join(' ')) / count);
    const lines = [''];
    for (const word of words) {
      const now = lines[lines.length - 1];
      const next = now ? `${now} ${word}` : word;
      // Go over the target by half a word at most.
      if (now && lines.length < count && (widthOf(now) + widthOf(next)) / 2 > target) lines.push(word);
      else lines[lines.length - 1] = next;
    }
    best = lines;
    // Stop once the block is no more than about three times as wide as it is high.
    if (Math.max(...lines.map(widthOf)) <= lines.length * 3.2) break;
  }
  return best;
}

export function lettering(text, colour, edge) {
  const ctx = makeCanvas(1, 1);
  ctx.font = `100px ${FONT}`;
  const widthOf = s => ctx.measureText(s).width / 100;
  const lines = wrap(text, widthOf);
  const size = Math.min(TALLEST, WIDEST / Math.max(...lines.map(widthOf), 0.1));
  const letters = [];
  lines.forEach((line, row) => {
    const y = (row - (lines.length - 1) / 2) * size * 0.98 + size * 0.34;
    const start = -widthOf(line) / 2;
    // Letters bob a little. Scripts whose letters join up stay in one piece.
    const loose = /^[\u0020-\u024f]+$/.test(line) ? [...line] : [line];
    let done = '';
    loose.forEach((letter, i) => {
      const w = widthOf(letter);
      const x = start + widthOf(done + letter) - w / 2;
      done += letter;
      if (letter === ' ') return;
      const bob = loose.length > 1 ? Math.sin(i * 2.4 + row * 1.7) : 0;
      letters.push({ text: letter, x: x * size, y: y + bob * size * 0.035, turn: bob * 0.06, size });
    });
  });
  const wide = Math.max(...lines.map(widthOf)) * size;
  const tall = lines.length * size;
  const around = { left: -wide / 2 - 0.1, right: wide / 2 + 0.1, top: -tall / 2 - 0.12, bottom: tall / 2 + 0.12 };
  const part = { letters, font: FONT, around };
  return [{ ...part, c: edge, fat: 0.03, plain: true }, { ...part, c: colour }];
}
