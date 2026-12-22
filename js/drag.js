// Drag to reorder a row, with a mouse, pen or finger. On touch screens a short press picks a tile up, so swiping still scrolls.

const PRESS = 280; // ms a finger has to rest before the tile lifts
const SLACK = 6; // px a mouse has to move before a click becomes a drag

/** @param dropped  called with the tiles' nodes in their new order */
export function makeSortable(row, dropped) {
  let held = null;

  const place = () => {
    const { node, grab } = held;
    node.style.transform = '';
    const at = () => node.getBoundingClientRect();
    const middle = held.x - grab + at().width / 2;
    // Neighbours move around the held tile, which stays in the page so that the finger keeps hold of it.
    for (let next; (next = node.nextElementSibling) && middle > next.getBoundingClientRect().left + next.offsetWidth / 2;) row.insertBefore(next, node);
    for (let before; (before = node.previousElementSibling) && middle < before.getBoundingClientRect().left + before.offsetWidth / 2;) row.insertBefore(before, node.nextSibling);
    node.style.transform = `translateX(${held.x - grab - at().left}px) scale(1.06)`;
  };

  const follow = () => {
    if (!held?.lifted) return;
    const { left, right } = row.getBoundingClientRect();
    if (held.x < left + 40) row.scrollLeft -= 8;
    if (held.x > right - 40) row.scrollLeft += 8;
    place();
    held.frame = requestAnimationFrame(follow);
  };

  const lift = () => {
    held.lifted = true;
    held.node.classList.add('held');
    follow();
  };

  const release = keep => {
    if (!held) return;
    const { node, lifted, timer, frame, start } = held;
    held = null;
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    if (!lifted) return;
    node.classList.remove('held');
    node.style.transform = '';
    if (!keep) return row.replaceChildren(...start);
    // The click that follows letting go shouldn't also select the tile.
    const swallow = e => { e.stopPropagation(); e.preventDefault(); };
    const listen = () => removeEventListener('click', swallow, { capture: true });
    addEventListener('click', swallow, { capture: true, once: true });
    addEventListener('pointerdown', listen, { capture: true, once: true }); // a new press is a new click
    setTimeout(listen);
    dropped([...row.children]);
  };

  row.addEventListener('pointerdown', e => {
    const node = [...row.children].find(n => n.contains(e.target));
    if (!node || e.button || held || e.target.closest('.remove') || row.children.length < 2) return;
    held = { node, id: e.pointerId, x: e.clientX, from: e.clientX, grab: e.clientX - node.getBoundingClientRect().left, start: [...row.children] };
    if (e.pointerType === 'touch') held.timer = setTimeout(lift, PRESS);
  });
  addEventListener('pointermove', e => {
    if (e.pointerId !== held?.id) return;
    held.x = e.clientX;
    if (held.lifted || Math.abs(held.x - held.from) < SLACK) return;
    if (e.pointerType === 'touch') release(false); // a swipe, so leave it to scroll
    else lift();
  });
  addEventListener('pointerup', e => { if (e.pointerId === held?.id) release(true); });
  addEventListener('pointercancel', e => { if (e.pointerId === held?.id) release(false); });
  addEventListener('keydown', e => { if (e.key === 'Escape') release(false); });
  row.addEventListener('touchmove', e => { if (held?.lifted) e.preventDefault(); }, { passive: false });
  row.addEventListener('contextmenu', e => { if (held?.lifted) e.preventDefault(); });
  row.addEventListener('dragstart', e => e.preventDefault());

  return { cancel: () => release(false) };
}
