// Where a card's notes panel goes in a timeline column: below the card, above
// it, or over part of it. DAY shows its whole column and does not scroll, so
// what does not fit there cannot be reached at all.

/** With less than this on both sides, a panel lies over the card's foot instead... */
export const MIN_NOTES_ROOM_PX = 240;
/** ...as tall as this at most, so the card still shows. */
export const NOTES_OVER_CARD_PX = 400;

/**
 * @param {number} natural the panel's height with nothing cut
 * @param {{above: number, below: number}} room the column's px on each side of the card
 * @param {number} cardHeight
 * @returns {{above: boolean, offset: number, maxHeight: number}} `offset` is
 *   from the card's own top (from its bottom when `above`); past `maxHeight`
 *   the panel scrolls.
 */
export function placeNotesPanel(natural, { above, below }, cardHeight) {
  if (natural > Math.max(above, below) && Math.max(above, below) < MIN_NOTES_ROOM_PX) {
    const maxHeight = Math.min(natural, NOTES_OVER_CARD_PX, above + cardHeight + below);
    return { above: false, offset: cardHeight + below - maxHeight, maxHeight };
  }
  const goesAbove = natural > below && above > below;
  return { above: goesAbove, offset: cardHeight, maxHeight: goesAbove ? above : below };
}
