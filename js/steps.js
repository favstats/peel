export const FPS = 30;

/**
 * Fewer pictures for the same animation: keeps one tick in every `every`, and joins repeats.
 * @returns [{ canvas, from, to }] with times in ticks of 1/30 s
 */
export function steps(frames, every) {
  const ticks = frames.flatMap(f => Array(f.hold).fill(f.canvas));
  const out = [];
  for (let from = 0; from < ticks.length; from += every) {
    const to = Math.min(ticks.length, from + every);
    const last = out[out.length - 1];
    if (last?.canvas === ticks[from]) last.to = to;
    else out.push({ canvas: ticks[from], from, to });
  }
  return out;
}

export const TOO_DETAILED = max => new Error(`This animation is too detailed to fit in ${Math.round(max / 1024)} KB. Raise the speed to shorten it, or use fewer party extras.`);
