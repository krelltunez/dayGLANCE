// Bring one row of a card into view inside the list that scrolls the card:
// a project card's task row on the Projects tab, asked for by the deadline
// strip (components/projects/ProjectDeadlineStrip.jsx).
//
// scrollIntoView on the row alone would centre the row and cut the card's
// header off; on the card alone it would leave a row far down a tall card
// below the fold. So: the card's top to the top of the list when the row is
// then on screen, and the row to the middle when it is not.

/** The nearest ancestor that scrolls vertically, or null. */
export function verticalScroller(el) {
  for (let node = el?.parentElement; node; node = node.parentElement) {
    const overflowY = getComputedStyle(node).overflowY;
    if (overflowY === 'auto' || overflowY === 'scroll') return node;
  }
  return null;
}

/**
 * How far the list has to scroll, in px (0: nothing to do). Rects are
 * viewport rects ({ top, bottom }), as getBoundingClientRect gives them.
 */
export function cardRowScrollDelta({ scroller, card, row, margin = 16 }) {
  const viewHeight = scroller.bottom - scroller.top;
  // The whole card is on screen already: it stays where the eye has it.
  if (card.top >= scroller.top && card.bottom <= scroller.bottom) return 0;
  // The card's top to the top of the list, when that shows the row…
  if (row.bottom - card.top + 2 * margin <= viewHeight) return Math.round(card.top - scroller.top - margin);
  // …else the row to the middle.
  return Math.round((row.top + row.bottom) / 2 - (scroller.top + scroller.bottom) / 2);
}

export function scrollCardRowIntoView(card, row) {
  const scroller = verticalScroller(card);
  if (!scroller) {
    row.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    return;
  }
  const delta = cardRowScrollDelta({
    scroller: scroller.getBoundingClientRect(),
    card: card.getBoundingClientRect(),
    row: row.getBoundingClientRect(),
  });
  if (delta !== 0) scroller.scrollBy({ top: delta, behavior: 'smooth' });
}
