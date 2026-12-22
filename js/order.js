// The order of the stickers in the tray, which is also their order in the ZIP.

/**
 * Puts items in the chosen order. New ones from a file that's already in it go next to that file's first; the rest go last.
 * @param order  keys like "3:12" (file, then sticker), first one first
 */
export function arrange(items, keyOf, order) {
  if (!order.length) return items;
  const fileOf = key => key.split(':')[0];
  const place = new Map();
  order.forEach((key, i) => {
    place.set(key, i);
    if (!place.has(fileOf(key))) place.set(fileOf(key), i);
  });
  const rank = item => place.get(keyOf(item)) ?? place.get(fileOf(keyOf(item))) ?? Infinity;
  return items.map((item, i) => ({ item, i, rank: rank(item) }))
    .sort((a, b) => (a.rank === b.rank ? a.i - b.i : a.rank - b.rank)).map(x => x.item);
}

/** "01 Happy.png", so files sort in the order they were given. */
export const numbered = names => names.map((name, i) => `${String(i + 1).padStart(Math.max(2, String(names.length).length), '0')} ${name}`);
